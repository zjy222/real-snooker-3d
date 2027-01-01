"""Bake the CC0 MakeHuman sources described in CAST.md into game-specific glTF assets.
Dependencies for authoring only: Python + NumPy + scipy. Run with the MPFB checkout as argument.
The texture pass uses the UV sets of only the rendered face, neck and hands.
"""
import sys, json, struct, os
from scipy.interpolate import RBFInterpolator
from pathlib import Path
out=Path(__file__).resolve().parents[1]/'src/render/models'
os.chdir(sys.argv[1])
import numpy as np, gzip
from pathlib import Path
src=Path('src/mpfb/data')
def obj(path):
    pts,uv,groups=[],[],{}
    group='main'
    for line in open(path,encoding='utf8'):
        args=line.split()
        if not args: continue
        key,args=args[0],args[1:]
        if key=='g':group=args[0]
        if key=='v':pts.append(list(map(float,args[:3])))
        if key=='vt':uv.append(list(map(float,args[:2])))
        if key=='f':groups.setdefault(group,[]).append([(int(p.split('/')[0])-1,int(p.split('/')[1])-1) for p in args])
    return np.array(pts),np.array(uv),groups
mesh,uv,groups=obj(src/'3dobjs/base.obj')
official='--official' in sys.argv
visitor='--visitor' in sys.argv
profile=[('caucasian','young',.6),('caucasian','old',.4)] if official else [('asian','young',.74),('caucasian','young',.26)]
if visitor:profile=[('caucasian','young',1.)]
for sex,age,weight in profile:
    for l in gzip.open(src/('targets/macrodetails/'+sex+'-male-'+age+'.target.gz'),'rt'):
        if l[0].isdigit():
            i,x,y,z=l.split()
            mesh[int(i)]+=np.array([x,y,z],float)*weight
body=groups['body']
def inds(group): return np.unique([a for f in groups[group] for a,b in f])
def joint(key):return mesh[inds('joint-'+key)].mean(0)

def fit(folder):
    path=next(Path(folder).glob('*.mhclo'))
    base,st,g=obj(path.with_suffix('.obj'))
    text=path.read_text(encoding='utf8')
    scale=np.ones(3)
    for l in text.splitlines():
        if l[1:7]=='_scale':
            key,a,b,d=l.split()
            i='xyz'.index(key[0])
            scale[i]=abs(mesh[int(a),i]-mesh[int(b),i])/float(d)
    maps=np.array([l.split() for l in text.split('verts 0')[1].splitlines() if len(l.split())==9][:len(base)],float)
    ids=maps[:,:3].astype(int)
    bary=maps[:,3:6]
    pts=(mesh[ids]*bary[:,:,None]).sum(1)+maps[:,6:]*scale
    w=(weights[ids]*bary[:,:,None]).sum(1)
    return pts,st,sum(g.values(),[]),w

class Model:
    def __init__(self):
        self.data=bytearray()
        self.doc=dict(asset=dict(version='2.0',generator='Fangcun cast'),scene=0,
                      scenes=[dict(nodes=[])],nodes=[],meshes=[],bufferViews=[],accessors=[])
    def node(self,**kw):
        nodes=self.doc['nodes']
        nodes.append(kw)
        self.doc['scenes'][0]['nodes'].append(len(nodes)-1)
        return len(nodes)-1
    def array(self,arr,ty='f',kind=None):
        arrays=self.doc['accessors']
        a=np.ascontiguousarray(arr,dtype=ty)
        view=dict(buffer=0,byteOffset=len(self.data),byteLength=a.nbytes)
        self.doc['bufferViews'].append(view)
        attr=dict(bufferView=len(arrays),componentType={'H':5123,'f':5126,'B':5121}[ty],
                 count=len(a),type=kind or ('SCALAR' if a.ndim==1 else 'VEC'+str(a.shape[1])))
        if attr['type']=='VEC3':attr.update(min=a.min(0).tolist(),max=a.max(0).tolist())
        arrays.append(attr)
        self.data.extend(a.tobytes())
        self.data.extend(bytes(-len(self.data)%4))
        return len(arrays)-1
    def add(self,name,pts,st,faces,w=None):
        lookup={};tri=[]
        for f in faces:
            ix=[lookup.setdefault(k,len(lookup)) for k in f]
            for i in range(1,len(f)-1):tri.append([ix[0],ix[i],ix[i+1]])
        iv,it=np.array(list(lookup)).T
        pos=pts[iv]
        normals=np.zeros_like(pts)
        tris=pos[np.array(tri)]
        n=np.cross(tris[:,1]-tris[:,0],tris[:,2]-tris[:,0])
        for col in range(3): np.add.at(normals,iv[np.array(tri)[:,col]],n)
        normals/=np.maximum(1e-8,np.linalg.norm(normals,axis=1,keepdims=True))
        uvcoords=st[it].copy()
        uvcoords[:,1]=1-uvcoords[:,1]
        attrs=dict(POSITION=self.array(pos),NORMAL=self.array(normals[iv]),TEXCOORD_0=self.array(uvcoords))
        opt={}
        if w is not None:
            value=np.maximum(w[iv],0)
            j=np.argsort(-value,axis=1)[:,:4]
            top=np.take_along_axis(value,j,axis=1)
            top/=np.maximum(1e-10,top.sum(1,keepdims=True))
            attrs.update(JOINTS_0=self.array(j,'B'),WEIGHTS_0=self.array(top))
            opt['skin']=0
        primitive=dict(attributes=attrs,indices=self.array(np.array(tri).flatten(),'H'))
        self.node(name=name,mesh=len(self.doc['meshes']),**opt)
        self.doc['meshes'].append(dict(primitives=[primitive]))
        if name=='skin':Path('visible-uv.json').write_text(json.dumps(uvcoords[tri].round(6).tolist()))
    def write(self,name):
        self.doc['buffers']=[dict(byteLength=len(self.data))]
        j=json.dumps(self.doc).encode()
        j+=b' '*(-len(j)%4)
        f=struct.pack('<4sIII4s',b'glTF',2,28+len(j)+len(self.data),len(j),b'JSON')+j
        (out/(name+'.glb')).write_bytes(f+struct.pack('<I4s',len(self.data),b'BIN\0')+self.data)

rig={'Chest':np.array([0.,.25,0.]),'Skull':joint('head'),'Hip':np.array([0.,.25,0.])}
for side,s in [('Left','l'),('Right','r')]:
    for key,j in [('Arm','shoulder'),('ForeArm','elbow'),('Hand','hand'),('Leg','upper-leg'),('Shin','knee'),('Ankle','ankle')]:
        rig[side+key]=joint(s+'-'+j)
weights=np.zeros((len(mesh),len(rig)))
source=json.load(open(src/'rigs/standard/weights.mixamo.json'))['weights']
for name,items in source.items():
    key=name.split(':')[-1]
    if key=='Head':key='Skull'
    if key=='Hips':key='Hip'
    if 'Hand' in key:key=key.split('Hand')[0]+'Hand'
    if key.endswith('UpLeg'):key=key.replace('UpLeg','Leg')
    elif key.endswith('Leg'):key=key.replace('Leg','Shin')
    elif 'Foot' in key or 'Toe' in key:key=('Left' if 'Left' in key else 'Right')+'Ankle'
    i=list(rig).index(key) if key in rig else 0
    for a,b in items:weights[int(a),i]+=float(b)
def world(pts):
    result=(pts+[0,8.1851,-.08])*.107
    if official or visitor:
        # Keep the wrist, shoulder and eye landmarks in the common actor space.
        y=result[...,1]
        anchors=[0,.075,.988,1.49,2.0] if official else [0,.078,1.0,1.498,2.0]
        result[...,1]=np.interp(y,anchors,[0,.073,.935,1.407,3.407-anchors[3]])
    return result
m=Model()
joints=[m.node(name=k,translation=world(p).tolist()) for k,p in rig.items()]
ibm=np.tile(np.eye(4),(len(rig),1,1))
ibm[:,3,:3]=-world(np.array(list(rig.values())))
m.doc['skins']=[dict(joints=joints,inverseBindMatrices=m.array(ibm.reshape(-1,16),kind='MAT4'))]
face=[f for f in body if all(mesh[i,1]>5.64 and abs(mesh[i,0])<1.04 for i,_ in f)]
def hands(sign):
    if official and sign==1:
        # Cut perpendicular to the forearm, behind the wrist. An axis-aligned
        # crop through this sloping hand would sever the base of the thumb.
        a=joint('l-hand')
        axis=a-joint('l-elbow')
        depth=(mesh-a)@(axis/np.linalg.norm(axis))
        return [f for f in body if all(depth[i]>-.42 and mesh[i,0]>3.6 and mesh[i,1]<3.45 for i,_ in f)]
    return [f for f in body if all(mesh[i,0]*sign>4.06 and mesh[i,1]<2.55 for i,_ in f)]
m.add('skin',world(mesh),uv,face+hands(1)+hands(-1),weights)
for name,folder in [('formal','clothes/male_elegantsuit01'),('hair','hair/short04' if official else 'hair/short02' if visitor else 'hair/short01'),
                    ('brows','eyebrows/eyebrow003'),('eyes','eyes/high-poly')]:
    pts,st,fs,w=fit(folder)
    if name!='formal':w[:]=0;w[:,1]=1
    m.add(name,world(pts),st,fs,w)
m.write('official' if official else 'visitor' if visitor else 'cast')
if visitor:sys.exit(0)


# Pose the hand from the anatomical joint markers. Preserve the normal thickness
# at each knuckle using off-axis anchors rather than flattening the mesh.
def pose(grip):
    source=[joint('l-hand'),joint('l-elbow')]
    target=[[-74,0,-3],[-320,0,-3]] if grip else [[-77,22,-88],[-250,92,-250]]
    digits=[
      [(-52,13,-42),(-35,17,-20),(-7,23,9),(16,26,14)],
      [(0,32,-16),(30,24,-14),(52,13,-10),(79,7,-7)],
      [(2,34,-38),(38,24,-42),(62,12,-44),(89,7,-48)],
      [(-6,29,-59),(24,22,-69),(45,12,-81),(65,7,-93)],
      [(-17,25,-76),(6,17,-92),(20,10,-105),(32,6,-121)]]
    if grip:
        digits=[[(-41,19,10),(-22,27,20),(10,32,22),(25,20,18)]]
        for i in range(4):
            y=27-18*i
            digits.append([(-4-i*2,y,-17),(26-i*2,y,-14),(36-i*2,y,8),(13-i*2,y,17)])
    if official:
        # Local X along the fingers, Y towards the thumb and Z into the palm.
        # Grip centre is also the centre of a 52.5 mm ball.
        target=[[-87,0,-34],[-342,0,-37]]
        digits=[[(-57,22,-18),(-40,34,-3),(-19,31,13),(-3,22,26)]]
        for k in range(4):
            y=27-k*18
            offset=[5,0,1,10][k]
            digits.append([(-11-offset,y,-34),(24-offset,y,-27),(34-offset,y,-3),(25-offset,y,18)])
        if grip==1:
            digits=[[(-57,22,-18),(-38,37,-7),(-16,44,2),(2,39,7)]]
            for k in range(4):
                y=27-k*18
                offset=[4,0,5,15][k]
                digits.append([(-10-offset,y,-34),(29-offset,y,-29),(50-offset,y,-17),(65-offset,y,-6)])
    if grip==3:
        # Spread greeting hand: palm faces away, thumb extends from the thenar.
        target=[[-87,0,-34],[-342,0,-37]]
        digits=[[(-60,27,-24),(-40,48,-20),(-21,63,-19),(-5,72,-16)]]
        for k in range(4):
            y=29-k*19
            offset=[6,0,6,21][k]
            digits.append([(-9-offset*.3,y,-34),(29-offset*.5,y*1.14,-34),(54-offset*.8,y*1.27,-32),(75-offset,y*1.36,-29)])
    for i,chain in enumerate(digits):
        for j,d in enumerate(chain):
            a=joint('l-finger-%d-%d'%(i+1,j+1))
            source.append(a);target.append(d)
            normal=np.array([.93,.35,-.04])
            if not grip:
                source.append(a+normal*.12)
                target.append(np.array(d)+[1,12,0])
    source.append(joint('l-hand')+[.25,.08,0])
    target.append([-74,0,-29] if grip else [-77,48,-88])
    if official:target[-1]=[-87,0,-60]
    fs=hands(1)
    ids=np.unique([a for f in fs for a,b in f])
    pts=mesh.copy()
    pts[ids]=RBFInterpolator(np.array(source),np.array(target),smoothing=.0006)(pts[ids])
    # Rotate each phalanx in its own frame, avoiding collapsed tips on tight curls.
    def frame(x,y):
        x=x/np.linalg.norm(x)
        z=np.cross(x,y);z/=np.linalg.norm(z)
        return np.array([x,np.cross(z,x),z]).T
    posed=np.zeros_like(pts)
    influence=np.zeros((len(mesh),1))
    for i,label in enumerate(['Thumb','Index','Middle','Ring','Pinky']):
        for j in range(3):
            items=source_weights['mixamorig:LeftHand'+label+str(j+1)]
            a=joint('l-finger-%d-%d'%(i+1,j+1))
            b=joint('l-finger-%d-%d'%(i+1,j+2))
            p,q=np.array(digits[i][j:j+2])
            src_axes=frame(b-a,[.91,.35,.1])
            axis=np.array([0,1,0]) if grip else np.array([0,0,1])
            dst_axes=frame(q-p,np.cross(axis,q-p))
            if i==0:dst_axes=frame(q-p,[0,1,0])
            dst_axes[:,0]*=np.linalg.norm(q-p)/np.linalg.norm(b-a)/100
            for ix,amount in items:
                posed[ix]+=(p+dst_axes@src_axes.T@(mesh[ix]-a)*100)*amount
                influence[ix]+=amount
    pts=pts*(1-influence)+posed
    # Relax discontinuities between weighted joints without smoothing across fingers.
    edges=np.array([(a[0],b[0]) for f in fs for a,b in zip(f,f[1:]+f[:1])])
    i,j=edges.T
    n=np.bincount(i,minlength=len(pts))
    for _ in range(4):
        mean=np.zeros_like(pts)
        np.add.at(mean,i,pts[j])
        delta=mean/np.maximum(n[:,None],1)-pts
        pts[ids]+=delta[ids]*np.clip(np.linalg.norm(delta[ids],axis=1,keepdims=True)*.16,.16,.68)
    if not grip:pts[ids,1]=np.maximum(.2,pts[ids,1])
    h=Model()
    h.add('palm',pts/1000,uv,fs)
    if official:
        # Regularise the proximal end and tuck the open edge inside the cuff.
        a=joint('l-hand')
        axis=a-joint('l-elbow')
        axis/=np.linalg.norm(axis)
        side=joint('l-finger-2-1')-joint('l-finger-5-1')
        side-=axis*(axis@side)
        side/=np.linalg.norm(side)
        normal=np.cross(axis,side)
        local=(mesh[ids]-a)@np.stack((axis,side,normal)).T
        weight=np.clip((.5-local[:,0])/.49,0,1)[:,None]
        aligned=local*np.array([72.,104.,92.])+np.array([-84.,0.,-34.])
        pts[ids]+=weight*(aligned-pts[ids])
        if grip==1:
            # The same hand at a lower tessellation for the upper rows.
            _,ix=np.unique(np.rint(pts[ids]/8),axis=0,return_inverse=True)
            ix=ix.reshape(-1)
            p=np.zeros((max(ix)+1,3))
            np.add.at(p,ix,pts[ids])
            p/=np.bincount(ix)[:,None]
            tri=np.array([(f[0][0],f[j][0],f[j+1][0]) for f in fs for j in range(1,len(f)-1)])
            tri=ix[np.searchsorted(ids,tri)]
            tri=tri[(tri[:,0]!=tri[:,1])&(tri[:,1]!=tri[:,2])&(tri[:,0]!=tri[:,2])]
            (out/'clap.json').write_text(json.dumps([p.round().astype(int).flatten().tolist(),tri.flatten().tolist()],separators=(',',':')))
        return pts/1000
    h.write('grip' if grip else 'bridge')
source_weights=source
if official:
    open_hand=pose(1)
    hold=pose(2)
    glove=Model()
    fs=hands(1)
    glove.add('glove',open_hand,uv,fs)
    iv=np.array(list(dict.fromkeys(pair for f in fs for pair in f)))[:,0]
    glove.doc['meshes'][0]['primitives'][0]['targets']=[dict(POSITION=glove.array((hold-open_hand)[iv]))]
    glove.write('glove')
    fingers=pose(3)
    salute=Model()
    salute.add('Acknowledgement',fingers,uv,fs)
    salute.doc['meshes'][0]['primitives'][0]['targets']=[dict(POSITION=salute.array((open_hand-fingers)[iv]))]
    salute.write('salute')
else:
    pose(0)
    pose(1)
