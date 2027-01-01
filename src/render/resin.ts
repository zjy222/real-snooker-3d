import * as T from 'three';
import { BALL_RADIUS } from './tableProfile';

// Coordinates are shared by the canopy mesh, environment probe and the ray/plane hit.
// A fixed cube map alone makes every ball mirror the centre of the table.
export const tubes = [-0.43, -0.23, 0.23, 0.43];
export const diffuser = 1.773;

export class Resin {
  private readonly balls = new Map<T.Mesh, T.Vector3[]>();
  clear() {
    this.balls.clear();
  }
  add(mesh: T.Mesh<T.SphereGeometry, T.MeshPhysicalMaterial>) {
    const near = Array.from({ length: 6 }, () => new T.Vector3(10, 10, 10));
    this.balls.set(mesh, near);
    mesh.material.onBeforeCompile = (s) => {
      s.uniforms.nearCentres = { value: near };
      s.fragmentShader =
        'uniform vec3 nearCentres[6];\n' +
        s.fragmentShader.replace(
          '#include <opaque_fragment>',
          `
        vec3 N=inverseTransformDirection(normal,viewMatrix);
        vec3 reflected=reflect(-inverseTransformDirection(normalize(vViewPosition),viewMatrix),N);
        vec3 surf=cameraPosition-(vec4(vViewPosition,0.)*viewMatrix).xyz;
        vec2 ceiling=surf.xz+reflected.xz*(${diffuser}-surf.y)/max(.015,reflected.y);
        vec2 band=vec2(abs(ceiling.x)-1.5,abs(abs(ceiling.y)-.33)-.173);
        float border=abs(abs(ceiling.y)-.33);
        float aa=clamp(fwidth(ceiling.y)*.42,.014,.15);
        float light=(1.-smoothstep(-aa,aa,max(band.x,band.y)))*
           smoothstep(.0,.034+aa,border)*smoothstep(.15,.56,reflected.y);
        float contact=1.;
        for(int i=0;i<6;i++){
          vec3 sep=nearCentres[i]-N;
          contact*=.66+.34*smoothstep(.96,1.98,dot(sep,sep));
        }
        float lower=1.-smoothstep(-1.,.12,N.y);
        outgoingLight*=mix(vec3(1.),vec3(.62,.71,.65),lower)*contact;
        outgoingLight+=vec3(1.,.982,.937)*light*.98;
        #include <opaque_fragment>`,
        );
    };
  }
  update() {
    const range = BALL_RADIUS * 2.43;
    for (const [m, list] of this.balls) {
      if (!m.visible) continue;
      let i = 0;
      for (const [other] of this.balls) {
        if (other === m || !other.visible || other.position.distanceToSquared(m.position) > range * range)
          continue;
        list[i++].subVectors(other.position, m.position).multiplyScalar(1 / BALL_RADIUS);
        if (i === list.length) break;
      }
      while (i < list.length) list[i++].set(10, 10, 10);
    }
  }
}
