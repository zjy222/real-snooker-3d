"""Blender background build. Coordinates in the design functions use Three's Y up, metres.
Run from the project directory. Optional -- <folder> also saves editable .blend files.
"""
from pathlib import Path
import bpy, bmesh, sys, math
from math import pi, sin, cos, exp, tau
from mathutils import Vector

out=Path.cwd()/'src/render/models'
source=Path(sys.argv[sys.argv.index('--')+1]) if '--' in sys.argv else None
def start():
    bpy.ops.wm.read_factory_settings(use_empty=True)
    bpy.context.scene.unit_settings.system='METRIC'
    bpy.context.scene.frame_start=0

def save(name):
    if source:
        source.mkdir(parents=True,exist_ok=True)
        bpy.ops.wm.save_as_mainfile(filepath=str(source/(name+'.blend')))
    bpy.ops.export_scene.gltf(filepath=str(out/(name+'.glb')),export_format='GLB',
        export_animations=False,export_morph_normal=False,export_materials='NONE')
    print('BUILT',name,(out/(name+'.glb')).stat().st_size)

def obj(name,points,faces,smooth=True):
    mesh=bpy.data.meshes.new(name)
    mesh.from_pydata([(x,-z,y) for x,y,z in points],[],faces)
    mesh.update()
    bm=bmesh.new()
    bm.from_mesh(mesh)
    bmesh.ops.recalc_face_normals(bm,faces=list(bm.faces))
    bm.to_mesh(mesh)
    bm.free()
    for f in mesh.polygons:f.use_smooth=smooth
    ob=bpy.data.objects.new(name,mesh)
    bpy.context.collection.objects.link(ob)
    return ob

def loft(name,rows,point,sides=48,closed=False):
    pts=[point(row,i*tau/sides) for row in rows for i in range(sides)]
    faces=[]
    for j in range(len(rows)-1+closed):
        for i in range(sides):
            a=j*sides+i
            b=j*sides+(i+1)%sides
            faces.append((a,b,(b+sides)%len(pts),(a+sides)%len(pts)))
    return obj(name,pts,faces)

def refine(ob):
    bpy.context.view_layer.objects.active=ob
    mod=ob.modifiers.new('surface','SUBSURF')
    mod.levels=1
    bpy.ops.object.modifier_apply(modifier=mod.name)
    for f in ob.data.polygons:f.use_smooth=True

def smooth(a,b,x):
    q=max(0,min(1,(x-a)/(b-a)))
    return q*q*(3-2*q)

def hand(grip=False):
    bpy.ops.import_scene.gltf(filepath=str(out/('grip.glb' if grip else 'bridge.glb')))
    ob=next(o for o in bpy.context.selected_objects if o.type=='MESH')
    bpy.context.view_layer.objects.active=ob
    bpy.ops.object.transform_apply(location=True,rotation=True,scale=True)
    ob.name='Pinch' if grip else 'Bridge'
    bm=bmesh.new()
    bm.from_mesh(ob.data)
    bmesh.ops.remove_doubles(bm,verts=list(bm.verts),dist=0.000001)
    bmesh.ops.join_triangles(bm,faces=list(bm.faces),cmp_seam=True,angle_face_threshold=.75,angle_shape_threshold=.85)
    bm.to_mesh(ob.data)
    bm.free()
    refine(ob)
    if grip:
        ob.shape_key_add(from_mix=False,name='Basis')
        pinch=ob.shape_key_add(from_mix=False,name='Flex')
        for v in pinch.data:
            x,y,z=v.co
            w=smooth(.004,.036,x)
            v.co.x-=.005*w
            v.co.y*=1-.19*w
        return
    # Rebuild knuckle ridges and tendons along the metacarpals. Leave the bearing
    # surface between thumb and index unobstructed at the cue's 35 mm saddle.
    for v in ob.data.vertices:
        x,y,z=v.co*1000
        if x>-89 and z>13:
            offset=0
            for k,l in enumerate([14,37,58,77]):
                ridge=l-(x+4)*(.82-.18*k)
                offset+=exp(-((y-ridge)/4.4)**2)*exp(-((x+31)/29)**2)*1.2
                offset+=exp(-((y-l)/8)**2-((x+4*k)/8)**2)*2.3
            v.co.z+=.001*offset*smooth(13,29,z)
        if abs(y)<9 and z>10:
            v.co.z=min(v.co.z,.035-math.sqrt(max(0,6.35**2-y*y))*.001)
        if z<2:v.co.z=.00038+z*.0008
    # Align the open wrist boundary with the sloping watch strap and hide the cut
    # under the leather. Compress the volar pad where it rests on the cloth.
    bm=bmesh.new()
    bm.from_mesh(ob.data)
    boundary={v.index for v in bm.verts if v.is_boundary}
    bm.free()
    for v in ob.data.vertices:
        x,z,y=v.co*1000
        d=(x+92)*.614-(z-101)*.789
        r=(x+92)*.789+(z-101)*.614
        w=1-smooth(5,45,d)
        if w<=0: continue
        a=math.atan2((y-24+.06*d)/22,r/32)
        r=r*(1-w)+cos(a)*31*w
        y=y*(1-w)+(24-.06*d+sin(a)*21.7)*w
        d=-26 if v.index in boundary else max(-32,d)
        v.co=Vector([-92+.614*d+.789*r,101-.789*d+.614*r,y])*.001
    ob.shape_key_add(from_mix=False,name='Basis')
    # Each digit has a separate anchored contact. The solved palm height drives
    # a pair of corrective shapes while the pads remain on the bed.
    for name,amount in [('Low',-.020),('Arch',.055)]:
        key=ob.shape_key_add(from_mix=False,name=name)
        for v in key.data:
            x,y,h=v.co*1000
            # The whole palm lifts as a unit. Bend the lengths of the four
            # digits down to the bed, never pin the underside of the palm.
            u=x+.47*max(0,y-44)
            tip=smooth(0,62,u+7*smooth(84,116,y))
            if amount<0:
                w=(1-tip)*smooth(0,24,h)
                v.co.z=max(.0003,v.co.z+amount*w)
            else:
                # A raised bridge pivots onto the fingertip, not the flat
                # middle pad. Rotate the last joint onto the nail's incline.
                end=78+9*smooth(18,41,y)-20*smooth(52,87,y)-33*smooth(94,115,y)
                reach=(x-end+7)
                joint=smooth(-38,-11,reach)*smooth(0,31,u)
                pad=max(.35,6+.48*(h-7)-.88*reach)
                rise=55*(1-smooth(0,1,max(0,u)/(end+.47*max(0,y-44)+3)))
                v.co.z=.001*((h+rise)*(1-joint)+pad*joint)
                v.co.x+=.001*(-12*tip+.58*(h-10)*sin(pi*tip)*(1-joint)+(.81*(h-7)-.49*reach-3)*joint)
    key=ob.shape_key_add(from_mix=False,name='Heel')
    for v in key.data:
        x,y,h=v.co*1000
        v.co.z+=.044*smooth(25,91,-x)
    for i,(tip,spread) in enumerate([(73,8),(82,47),(61,91),(29,119)]):
        key=ob.shape_key_add(from_mix=False,name='Pad'+str(i))
        for v in key.data:
            x,y,h=v.co*1000
            w=smooth(tip-52,tip,x)*exp(-((y-spread)/16)**2)
            v.co.z+=.013*w
            v.co.y+=.003*w*(i-1)
    # Local digit paths are defined on the dorsal side in millimetres. Bend the
    # intermediate joints, keep the pads down and leave the shaft saddle fixed.
    for name in ('Fan','Cushion','Tripod','Steep','Release'):
        key=ob.shape_key_add(from_mix=False,name=name)
        for v in key.data:
            x,y,h=v.co*1000
            palm=smooth(-85,-12,x)
            finger=smooth(-12,38,x)
            thumb=(1-smooth(-3,4,y))*smooth(-46,-4,x)
            saddle=max(smooth(4,22,abs(y)),smooth(4,30,x))
            arc=sin(pi*smooth(-8,74,x))*smooth(2,17,y)
            index=(1-smooth(17,31,y))*smooth(-6,8,y)*smooth(4,72,x)
            outside=smooth(39,88,y)
            dx=dy=dz=0
            if name=='Fan':
                dy=finger*(y-37)*.206
                dx=4*index-7*outside*finger
                dz=-.18*h*finger*smooth(2,13,h)
            if name=='Cushion':
                # Forefinger hooks lightly over the shaft and the other digits
                # bear against the bevel. Rotate around the proximal joint.
                dx=-9*index-5*outside*finger
                dy=-9*index-10*outside*finger
                dz=23*index+15*arc+3*thumb
            if name=='Tripod':
                dx=-9*smooth(-5,74,x)-4*outside*palm
                dy=10*outside*finger-5*index
                dz=3*arc*(1-smooth(38,64,x+.47*max(0,y-44)))+3*thumb
            if name=='Steep':
                dx=-21*smooth(2,76,x)-5*outside*palm
                dy=14*smooth(-3,24,x)+7*outside*finger
                dz=5*arc*(1-smooth(38,64,x+.47*max(0,y-44)))+4*thumb
            if name=='Release':
                dx=-10*finger
                dy=-(y-38)*.17*finger-10*thumb
                dz=-8*finger+7*arc+4*thumb
            v.co+=Vector((dx,dy,dz))*.001*saddle
    # Nail beds use the hand UVs.
    ob.data.update()

def tailor():
    # Tailored fabric with asymmetric bellows, eased double seam and hollow cuff.
    def cloth(x,a):
        t=(-x-.09)
        base=.040+.018*smooth(0,.29,t)
        s=sin(5*a+17*t)+.65*cos(8*a-8*t)+.29*sin(3*a+25*t)
        f=sin(101*t+2*sin(2*a)+.7*cos(6*a+8*t))
        r=base+.003*s+.004*f**3*exp(-((t-.055)/.083)**2)+.0016*cos(11*a+9*t)
        tuck=smooth(-.116,-.092,x)
        r=r*(1-tuck)+.035*tuck
        return x+.002*s,.91*r*cos(a),1.05*r*sin(a)
    loft('Oxford',[-.70+i*.622/104 for i in range(105)],cloth,72)
    def cuff(row,a):
        x,r=row
        return (x+.003*cos(a)+.0015*sin(2*a),r*.89*cos(a),r*1.088*sin(a))
    loft('FrenchCuff',[(-.100,.040),(-.099,.041),(-.096,.041),(-.065,.039),(-.047,.039),(-.046,.038),(-.046,.034),(-.053,.034),(-.097,.036)],cuff,64,True)
    for i,x in enumerate([-.049,-.095]):
        loft('Piping'+str(i),[(x+.00052*cos(a*pi/4),(.03915 if not i else .041)+.00054*sin(a*pi/4)) for a in range(8)],cuff,64,True)
    loft('Wrist',[(-.092,.019),(-.049,.026),(-.022,.027),(-.014,.024),(-.003,.021),(.008,.0001)],cuff,64)
    loft('Calfskin', [(-.033,.031),(-.032,.032),(-.011,.032),(-.010,.031),(-.010,.028),(-.033,.028)],cuff,64,True)
    for x in [-.031,-.012]:
        loft('Edge',[(x+.00032*cos(a*pi/4),.032+.00036*sin(a*pi/4)) for a in range(8)],cuff,64,True)
    for name,h,r in [('Stud',.034,.0047),('Inlay',.035,.0036)]:
        loft(name,[(h-.0014,r),(h,r),(h+.0006,r*.88),(h+.0006,.00001)],lambda p,a:(-.070+cos(a)*p[1],p[0],.008+sin(a)*p[1]),32)
    # Watch case tilted towards the shooter
    def turn(p,a):
        y,r=p
        return (r*cos(a),y,r*sin(a))
    loft('Case',[(.026,.016),(.027,.0205),(.029,.021),(.032,.021),(.033,.020),(.034,.0195),(.034,.0178),(.030,.0178)],turn,72,True)
    loft('Bezel',[(.033,.0198),(.034,.0200),(.0346,.019),(.0346,.0183),(.034,.0178)],turn,72,True)
    loft('Dial',[(.032,.018),(.033,.018),(.033,.00001)],turn,72)
    loft('Crystal',[(.0345,.0185),(.035,.0173),(.0355,.012),(.0356,.00001)],turn,72)
    for side in [-1,1]:
        for s in [-1,1]:
            ring=[(0,.002),(.009,.0017),(.012,.0002)]
            loft('Lug',ring,lambda p,a:(s*(.011+p[1]*cos(a)),.030-p[0]*.79+p[1]*sin(a),side*(.014+p[0]*.84)),16)
    loft('Crown',[(-.022,.0021),(-.021,.0024),(-.020,.0021)],lambda p,a:(p[0],.0295+p[1]*cos(a),p[1]*sin(a)),24)

def leg(pool):
    if pool:
        rows=[(0,.071),(.018,.076),(.044,.074),(.061,.064),(.074,.065),(.085,.076),(.12,.080),(.31,.088),(.43,.094),(.49,.086),(.505,.100),(.56,.105),(.585,.105)]
    else:
        rows=[(0,.065),(.019,.070),(.042,.067),(.056,.057),(.068,.066),(.081,.091),(.095,.092),(.107,.075),(.12,.063),(.14,.068),(.164,.081),(.19,.087),(.26,.083),(.40,.071),(.431,.065),(.444,.073),(.454,.077),(.461,.068),(.48,.068),(.506,.092),(.526,.098),(.546,.089),(.560,.072),(.575,.093),(.61,.098),(.67,.102)]
    def section(p,a):
        h,r=p
        if pool:
            r*=1/(abs(cos(a))**5+abs(sin(a))**5)**.2
        else:r-=.005*max(0,cos(16*a))**2*smooth(.16,.215,h)*(1-smooth(.38,.43,h))
        return r*cos(a),h,r*sin(a)
    loft('Pillar',rows,section,64)
    for h,r in ([(.027,.076),(.082,.077),(.512,.102)] if pool else [(.022,.071),(.09,.093),(.451,.078),(.60,.099)]):
        loft('Collar',[(h-.005,r-.002),(h-.004,r+.001),(h+.003,r+.001),(h+.005,r-.002)],section,64)
    loft('Adjuster',[(.001,.001),(.001,.068),(.01,.069),(.012,.066)],lambda p,a:(p[1]*cos(a),p[0],p[1]*sin(a)),48)

for name,fn in [('bridgeHD',hand),('pinchHD',lambda:hand(True)),('atelier',tailor),('caromLeg',lambda:leg(True)),('theatreLeg',lambda:leg(False))]:
    if '--bridge-only' in sys.argv and name!='bridgeHD':continue
    start()
    fn()
    save(name)
