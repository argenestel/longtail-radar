import * as T from 'three'
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js'
import { RectAreaLightUniformsLib } from 'three/addons/lights/RectAreaLightUniformsLib.js'

// All motion is a function of film time. No RAF, advancing simulation or temporal noise.
const query = new URLSearchParams(location.search)
const portrait = query.has('portrait')
const scale = Number(query.get('scale') || 1)
const [width, height] = portrait ? [720, 1280] : [1920, 1080]
const w = Math.round(width * scale), h = Math.round(height * scale)
const renderer = new T.WebGLRenderer({ antialias: false })
renderer.setSize(w, h, false)
renderer.domElement.style.width = `${width}px`
renderer.domElement.style.height = `${height}px`
renderer.transmissionResolutionScale = .61
renderer.toneMapping = T.ACESFilmicToneMapping
renderer.toneMappingExposure = 1.05
const scene = new T.Scene()
scene.background = new T.Color(0x11100f)
scene.fog = new T.FogExp2(0x11100f, .059)
const camera = new T.PerspectiveCamera(portrait ? 46 : 34.5, width / height, .2, 48)
const screen = new T.Scene()
const ortho = new T.OrthographicCamera(-1, 1, 1, -1, 0, 1)
const target = new T.WebGLRenderTarget(w, h, {
  type: T.HalfFloatType, samples: 2, depthTexture: new T.DepthTexture(w, h),
})
const raw = (color) => new T.MeshBasicMaterial({color})
const brushed = (color, roughness = .63, metalness = .15) => new T.MeshStandardMaterial({color, roughness, metalness})
function mesh(geo, mat, x = 0, y = 0, z = 0, parent = scene) {
  const m = new T.Mesh(geo, mat)
  m.position.set(x, y, z)
  parent.add(m)
  return m
}
function box(a, b, c, mat, x, y, z, bevel = 0, parent = scene) {
  const geo = bevel ? new RoundedBoxGeometry(a, b, c, 2, bevel) : new T.BoxGeometry(a, b, c)
  return mesh(geo, mat, x, y, z, parent)
}
const clamp = T.MathUtils.clamp
const lerp = T.MathUtils.lerp
const smooth = (a, b, x) => T.MathUtils.smoothstep(x, a, b)
const fall = (a, b, x) => 1 - smooth(a, b, x)
const bell = (x) => Math.exp(-x * x)
const vec = (x,y,z) => new T.Vector3(x,y,z)
const steel = brushed(0x353330, .44, .55)
const carbon = brushed(0x211f1d, .75, .13)
const rubber = brushed(0x151412, .85, .1)
const lip = brushed(0x5d5244, .4, .57)
const seam = raw(0x100e0c)

// Reflection rig: warm overhead strip and two neutral bounce cards, no image dependencies.
const studio = new T.Scene()
studio.background = new T.Color(0x211e19)
function card(x,y,z,a,b,color, intensity, to = vec(0,.4,0)) {
  const m = mesh(new T.PlaneGeometry(a,b), new T.MeshBasicMaterial({ color: new T.Color(color).multiplyScalar(intensity), side:T.DoubleSide }), x,y,z,studio)
  m.lookAt(to)
}
card(-2,5,1,7,1.8,0xffe2bd, 4)
card(4,3,-4,3,5,0xe4ebdc, 2.7)
card(-6,1,2,2,3,0xffc69b, 1.1)
card(0,1,5,7,3,0xd1d6ca, .6)
const pmrem = new T.PMREMGenerator(renderer)
scene.environment = pmrem.fromScene(studio, .025, .1, 20).texture
scene.environmentIntensity = .49
pmrem.dispose()
RectAreaLightUniformsLib.init()
function panel(x,y,z,a,b,color,power,to) {
  const light = new T.RectAreaLight(color,power,a,b)
  light.position.set(x,y,z)
  light.lookAt(to)
  scene.add(light)
}
panel(-.9,5,2.1,6,2.1,0xffe4c1,6.6,vec(-.2,0,-.2))
panel(4.7,2.7,-3.9,2.25,5,0xc4e2ec,5,vec(1,1,0))
const fill = new T.PointLight(0xffdebb, 20, 17, 2)
fill.position.set(-3.65,2.65,2.2)
scene.add(fill)

const backdrop = brushed(0x24211e, .88, .04)
box(120,.25,120,brushed(0x211f1c,.64,.14),0,-.63,0)
box(95,18,.4,backdrop,0,7,-7)
for (let i=0; i<15; i++) {
  const x = -12 + i * 1.28
  box(.93,14,.46,i % 2 ? backdrop : carbon,x,6,-6.6,.024)
  box(.02,14,.01,steel,x+.427,6,-6.364)
}
// Grazing architectural bounce, kept under key so the room reads without framing the copy.
const bounce = new T.PointLight(0xd7cabe, 37, 18, 2)
bounce.position.set(1.0,2.3,-4.1)
scene.add(bounce)
box(25,.07,.25,steel,-1,-.15,-6.34,.016)
box(25,.022,.05,lip,-1,-.085,-6.28)
for (let i=-8; i<12; i++) {
  box(.017,.005,32,seam,i*2.55,-.502,-.1)
  box(60,.004,.017,seam,0,-.501,i*2.55)
}

// A shallow, layered graphite bed. The price rail and all fixtures share its datum.
const bed = new T.Group()
bed.position.set(-.63,-.001,-.2)
bed.rotation.y = -.31
scene.add(bed)
box(10.4,.2,3.55,rubber,0,-.405,0,.06,bed)
box(10.55,.30,3.67,steel,0,-.255,0,.085,bed)
box(10.5,.21,3.63,carbon,0,-.1,0,.071,bed)
box(10.39,.018,.022,lip,0,-.105,1.828,.004,bed)
box(10.4,.019,.48,rubber,0,.007,.029,.014,bed)
for (const z of [-1.57, .44, 1.44]) box(10.27,.012,.017,steel,0,.008,z,.005,bed)
box(10.35,.014,.032,lip,0,.013,.22,.006,bed)
box(10.35,.01,.012,raw(0x6b4a33),0,.022,.211,.004,bed)
// Batched ticks are tiny kerfs in the rail, not a UI scale.
const ticks = new T.InstancedMesh(new T.BoxGeometry(1,1,1), lip, 81)
const dummy = new T.Object3D()
for (let i=0; i<81; i++) {
  dummy.position.set(-5.11+i*.1275,.012,i%5 === 0 ? .35 : .392)
  dummy.scale.set(.009,.007,i%5 === 0 ? .15 : .068)
  dummy.updateMatrix()
  ticks.setMatrixAt(i,dummy.matrix)
}
bed.add(ticks)
function shadow(parent,x,z,sx,sz,opacity, y = .018) {
  const material = new T.ShaderMaterial({
    transparent:true, depthWrite:false,
    uniforms:{ density:{value:opacity} },
    vertexShader:`varying vec2 p; void main(){p=uv*2.-1.; gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);}`,
    fragmentShader:`varying vec2 p; uniform float density; void main(){float a=exp(-dot(p,p)*4.)*(1.-smoothstep(.69,1.,length(p)));gl_FragColor=vec4(.004,.003,.002,a*density);}`,
  })
  mesh(new T.PlaneGeometry(sx,sz),material,x,y,z,parent).rotation.x=-Math.PI/2
}
shadow(bed,0,0,13.5,5.7,.92,-.499)

function polygon(points) {
  const shape = new T.Shape()
  points.forEach(([x,y],i) => i ? shape.lineTo(x,y) : shape.moveTo(x,y))
  shape.closePath()
  return shape
}
function wafer(outline, depth, bevel) {
  const geo = new T.ExtrudeGeometry(polygon(outline),{depth, bevelEnabled: true, bevelSegments: 2, steps: 1, bevelSize: bevel, bevelThickness: bevel*.72})
  geo.translate(0,0,-depth/2)
  return geo
}
function outline(w,h) {
  return [[-w/2,.1],[w/2-.095,.1],[w/2,.195],[w/2,h-.17],[w/2-.17,h],[-w/2+.13,h],[-w/2,h-.13]]
}
function path(points, radius, mat, parent, closed = false) {
  const curve = new T.LineCurve3()
  const combined = new T.CurvePath()
  for (let i=1; i<points.length; i++) combined.add(new T.LineCurve3(points[i-1],points[i]))
  if (closed) combined.add(new T.LineCurve3(points.at(-1),points[0]))
  // Each piece is rendered as one tube; the fine curves in the seal use a single spline below.
  if (combined.curves.length === 1) {
    curve.v1.copy(points[0]); curve.v2.copy(points[1])
    return mesh(new T.TubeGeometry(curve, 1, radius, 5, false),mat,0,0,0,parent)
  }
  return mesh(new T.TubeGeometry(combined, 64, radius, 5, closed),mat,0,0,0,parent)
}
const coralGlass = new T.MeshPhysicalMaterial({ color:0xff9b97, roughness:.095, transmission:.79, thickness:.21, attenuationColor: new T.Color(0xf78576), attenuationDistance:.69, ior:1.48, clearcoat:.68, clearcoatRoughness:.12, envMapIntensity:1.47 })
const coralEdge = new T.MeshStandardMaterial({ color:0x754740,roughness:.48, metalness:.48, emissive:0x5e2319, emissiveIntensity:.46 })
const frostFront = { value: -1 }
const privateGlass = new T.MeshPhysicalMaterial({color:0x4898b0, roughness:.48, transmission:1, thickness:.10, ior:1.41, envMapIntensity:1.13, clearcoat:.44, clearcoatRoughness:.21})
privateGlass.onBeforeCompile = (shader) => {
  shader.uniforms.frostFront = frostFront
  shader.vertexShader = `varying vec3 etched;\n${shader.vertexShader}`.replace('#include <begin_vertex>', '#include <begin_vertex>\netched = position;')
  shader.fragmentShader = `varying vec3 etched; uniform float frostFront;
    float grain(vec3 p){p=fract(p*.1031);p+=dot(p,p.yzx+33.33);return fract((p.x+p.y)*p.z);}
    float frostNoise(vec3 p){vec3 i=floor(p),f=fract(p);f=f*f*(3.-2.*f);
    return mix(mix(mix(grain(i),grain(i+vec3(1,0,0)),f.x),mix(grain(i+vec3(0,1,0)),grain(i+vec3(1,1,0)),f.x),f.y),
    mix(mix(grain(i+vec3(0,0,1)),grain(i+vec3(1,0,1)),f.x),mix(grain(i+vec3(0,1,1)),grain(i+vec3(1)),f.x),f.y),f.z);}
  ` + shader.fragmentShader
  shader.fragmentShader = shader.fragmentShader.replace('#include <color_fragment>', `#include <color_fragment>
    float grainF=frostNoise(etched*68.);
    float mottled=frostNoise(etched*6.)*.6+frostNoise(etched*17.)*.4;
    float boundary=etched.y+etched.x*.21+(mottled-.5)*.11-frostFront;
    float frost=smoothstep(-.11,.07,boundary);
    float wave=exp(-abs(boundary)*39.);
    diffuseColor.rgb *= mix(1.38,(.72+grainF*.24+mottled*.25),frost);
  `).replace('#include <roughnessmap_fragment>', `#include <roughnessmap_fragment>
    roughnessFactor=mix(.028,.49+grainF*.18,frost);
  `).replace('#include <transmission_fragment>', T.ShaderChunk.transmission_fragment.replace('material.transmission = transmission;', 'material.transmission = transmission * (1. - frost);'))
    .replace('#include <emissivemap_fragment>', `#include <emissivemap_fragment>
    totalEmissiveRadiance += vec3(.055,.73,.88)*wave*.37;
  `)
}

const positions = [-2.95,-1.53,-.09,1.95]
const plates = []
let seed = 1463
function rand() {seed=(Math.imul(seed,1664525)+1013904223)>>>0;return seed/4294967296}
const shardGlass = new T.MeshStandardMaterial({ color:0xac5f52,roughness:.27,metalness:.58,emissive:0x482215,emissiveIntensity:.54,envMapIntensity:1.8 })
positions.forEach((x,i) => {
  const locked = i===3
  const plate = new T.Group()
  plate.position.set(x,.05,.028)
  plate.rotation.y=.32
  bed.add(plate)
  const a = [1.02,1.12,1.25,1.70][i], b = [1.26,1.49,1.76,2.65][i]
  const plateOutline = outline(a,b)
  const body = new T.Group()
  plate.add(body)
  const depth = locked ? .172 : .084
  mesh(wafer(plateOutline,depth,locked?.038:.027),locked ? privateGlass : coralGlass,0,0,0,body)
  if (!locked) {
    const contour = plateOutline.map(([x,y])=>vec(x,y,depth/2+.012))
    path(contour, .009, coralEdge, body, true)
    for (const sign of [-1,1]) {
      path([vec(sign*(a/2-.085),.28,depth/2+.012),vec(sign*(a/2-.085),b-.21,depth/2+.012)],.0055,coralEdge,body)
    }
    // A machined backing vane stays legible through each public pane.
    const vane = box(.22,b*.79,.046,steel,-a*.19,b*.49,-.181,.015,body)
    vane.rotation.z=-.19
    for (const side of [-1,1]) box(.015,b*.79,.011,coralEdge,-a*.19+side*.124,b*.49,-.158,.004,body).rotation.z=-.19
  }
  shadow(bed,x,.01,a*2.7,1.3,.8)
  box(a+.27,.105,.37,steel,0,.015,0,.037,plate)
  box(a+.132,.055,.255,rubber,0,.075,0,.018,plate)
  box(a+.09,.022,.022,locked ? steel : coralEdge,0,.071,.192,.004,plate)
  for (const side of [-1,1]) {
    box(.064,.058,.29,lip,side*(a/2+.04),.056,0,.012,plate)
  }
  const shards = []
  if (!locked) {
    // Jittered triangle fracture, with seeded ballistic paths and independent spin.
    const rows = 5, cols = 4
    const grid = Array.from({length: rows+1},(_,r) => Array.from({length:cols+1},(_,c) => [
      (c/cols-.5)*a+(c===0||c===cols ? 0 : (rand()-.5)*.16),
      .13+(r/rows)*(b-.17)+(r===0||r===rows ? 0 : (rand()-.5)*.15),
    ]))
    for (let r=0; r<rows; r++) for (let c=0; c<cols; c++) {
      const quad = [grid[r][c],grid[r][c+1],grid[r+1][c+1],grid[r+1][c]]
      for (const ids of [[0,1,2],[0,2,3]]) {
        const corner=ids.map(id=>quad[id])
        const u=corner.reduce((s,p)=>s+p[0]/3,0), v=corner.reduce((s,p)=>s+p[1]/3,0)
        const shard=mesh(wafer(corner.map(([x,y])=>[x-u,y-v]),.04,.004),shardGlass,u,v,0,plate)
        shards.push({shard,u,v,vx:.16+rand()*.8+(u/a)*2,vy:.02+rand()*.69,vz:(rand()-.5)*3.1,rx:(rand()-.5)*9,ry:(rand()-.5)*10,rz:(rand()-.5)*7})
      }
    }
  }
  plates.push({plate,body,shards})
})

// The proof is a backlit, inlaid Shroud mark. It is dark and physically occluded until trigger.
const proof = new T.Group()
plates[3].plate.add(proof)
const sealMat = raw(0xffffff)
const sealColor = new T.Color(0x63dcee)
const sealEdge = raw(0xffffff)
const rimColor = new T.Color(0x36a8bf)
const stamp = new T.Group()
stamp.position.set(0,1.48,-.111)
proof.add(stamp)
const arch = []
for(let i=0;i<=42;i++) {
  const t=i/42
  arch.push(vec(-.39+.78*t,-.31+.62*Math.pow(Math.sin(Math.PI*t),.88),0))
}
mesh(new T.TubeGeometry(new T.CatmullRomCurve3(arch),42,.029,8,false),sealMat,0,0,0,stamp)
path([vec(-.31,-.105,0),vec(.31,-.105,0)],.016,sealMat,stamp)
for (const sign of [-1,1]) path([vec(sign*.49,-.105,0),vec(sign*.40,-.105,0)],.015,sealMat,stamp)
const corners = outline(1.28,1.01).map(([x,y]) => vec(x,y-.551,-.005))
path(corners,.008,sealEdge,stamp,true)
const rim = outline(1.70,2.65).map(([x,y])=>vec(x,y,.103))
const edgeLight = path(rim,.011,sealEdge,proof,true)
edgeLight.visible=false

// Two curving extrusions with graded tails: a narrow, artificial hunt, then a slower decisive mark print.
const trackLight = new T.PointLight(0xff775c,0,4.2,2)
bed.add(trackLight)
const ribbonMat = new T.ShaderMaterial({
  transparent:true, depthWrite:false, blending:T.AdditiveBlending, side:T.DoubleSide,
  uniforms:{ tint:{value:new T.Color()}, gain:{value:0} },
  vertexShader:`varying vec2 st; void main(){st=uv;gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);}`,
  fragmentShader:`varying vec2 st; uniform vec3 tint; uniform float gain;
    void main(){float y=abs(st.y-.5)*2.;float tail=pow(st.x,1.59)*(1.-smoothstep(.94,1.,st.x));
    float core=exp(-y*y*42.);float wing=exp(-y*y*7.);
    gl_FragColor=vec4(tint*(.7+1.9*core),gain*tail*(core*.8+wing*.32));}`,
})
const ribbon = new T.PlaneGeometry(1,1,96,1)
const signal = mesh(ribbon,ribbonMat,0,0,0,bed)
signal.renderOrder=1
signal.frustumCulled=false
const warm = new T.Color(0xff9270), neutral = new T.Color(0xffddaf), cool = new T.Color(0x50daf2)
const pulseMat = new T.MeshBasicMaterial({ color:0x50daf2,transparent:true,depthWrite:false,blending:T.AdditiveBlending })
const pulseRoot = new T.Group()
pulseRoot.position.set(positions[3],.037,0)
bed.add(pulseRoot)
const pulse = mesh(new T.RingGeometry(.965,1,96),pulseMat,0,0,0,pulseRoot)
pulse.rotation.x = -Math.PI/2
pulse.scale.set(1,.53,1)
const kick = 6.71
const huntEnd = .99
function hunt(t) {
  const p=clamp((t-.62)/2.56,0,1)
  return lerp(-5.3,huntEnd,p)-.34*smooth(3.18,3.59,t)
}
function breath(t) {
  const p=smooth(4.35,7.65,t)
  return lerp(-5.4,3.78,p)
}
const breaks = positions.slice(0,3).map(x => .62+(x+5.3)/(huntEnd+5.3)*2.56)
function rail(t) {
  const isHunt = t < 3.92
  const x = isHunt ? hunt(t) : breath(t)
  const length = isHunt ? 2.45 : 3.05
  const span = ribbon.attributes.position
  for (let i=0; i<span.count; i++) {
    const s=ribbon.attributes.uv.getX(i), side=ribbon.attributes.uv.getY(i)*2-1
    const px=x-(1-s)*length
    const y=isHunt ? .18+.21*bell((px+4.65)*1.6)+.14*Math.sin(px*2.6)+1.42*bell((px-.77)*4.8) : .26+.17*smooth(-3.8,2.6,px)+.22*bell((px-1.98)*1.48)
    const z=isHunt ? .14+s*.16 : .12+s*.075
    span.setXYZ(i,px,Math.max(.1,y)+side*.107,z+side*.068)
  }
  span.needsUpdate=true
  const amount=isHunt ? smooth(.48,.92,t)*fall(3.13,3.78,t) : smooth(4.37,4.87,t)*fall(7.75,8.42,t)
  signal.visible=amount>.0001
  ribbonMat.uniforms.gain.value=amount*(isHunt ? 1.4 : 1.48)
  ribbonMat.uniforms.tint.value.copy(isHunt ? warm : neutral).lerp(cool, smooth(kick,kick+.21,t))
  trackLight.color.copy(ribbonMat.uniforms.tint.value)
  trackLight.position.set(x-.15,.35,.37)
  trackLight.intensity=amount*(isHunt ? 5.3 : 6.5)
}

// Fixed anamorphic lens pass: mild defocus off the subject plane and restrained halation.
const grade = new T.ShaderMaterial({
  uniforms: {image:{value:target.texture}, depths:{value:target.depthTexture},px:{value:new T.Vector2(1/w,1/h)},focus:{value:10}, iris:{value:1}, portrait:{value:Number(portrait)}},
  vertexShader:`varying vec2 st; void main(){st=uv;gl_Position=vec4(position.xy,0.,1.);}`,
  fragmentShader:`varying vec2 st; uniform sampler2D image,depths;uniform vec2 px;uniform float focus,iris,portrait;
    vec3 tap(vec2 off){return texture2D(image,st+off*px).rgb;}
    vec3 bloom(vec2 off){return max(tap(off)-.72,0.);}
    void main(){
      float d=texture2D(depths,st).r;float depth=.2*48./(48.-d*(48.-.2));
      float b = clamp(abs(depth-focus)*.61-.95,0.,4.5);
      vec3 col=tap(vec2(0))*.35;
      col += (tap(vec2(b,0))+tap(vec2(-b,0))+tap(vec2(0,b))+tap(vec2(0,-b)))*.12;
      col += (tap(vec2(b,b))+tap(vec2(-b,b))+tap(vec2(b,-b))+tap(vec2(-b,-b)))*.0425;
      col += (bloom(vec2(4,0))+bloom(vec2(-4,0))+bloom(vec2(0,3))+bloom(vec2(0,-3)))*.037;
      col += (bloom(vec2(13,2))+bloom(vec2(-13,-2)))*.019;
      float side=mix(.36+.64*smoothstep(.26,.57,st.x),.29+.71*(1.-smoothstep(.52,.92,st.y)),portrait);
      float edge=1.-.43*dot((st-vec2(mix(.73,.53,portrait),mix(.54,.29,portrait)))*vec2(.96,1.06),(st-vec2(mix(.73,.53,portrait),mix(.54,.29,portrait)))*vec2(.96,1.06));
      vec3 toe=vec3(.010,.0094,.0086);
      col=toe+col*side*edge*iris;
      gl_FragColor=vec4(col,1.);
      #include <tonemapping_fragment>
      #include <colorspace_fragment>
    }`,
})
mesh(new T.PlaneGeometry(2,2),grade,0,0,0,screen).frustumCulled=false

document.body.append(renderer.domElement)
window.draw = (time) => {
  const t=((time%12)+12)%12
  const dolly = .5-.5*Math.cos(t/12*2*Math.PI)
  camera.position.set((portrait?3.65:3.05)-.74*dolly,(portrait?4.1:3.18)+.24*dolly,(portrait?13.1:10.3)-.6*dolly)
  camera.lookAt(portrait ? -.59 : -.78, portrait ? 1.14 : 1.05, 0)
  camera.setViewOffset(width,height,width*(portrait?.035:-.162),height*(portrait?-.248:.017),width,height)
  grade.uniforms.focus.value=camera.position.distanceTo(vec(.5,1.05,.1))
  // A closing light shutter lets the chamber reset, not visibly rewind the fracture.
  grade.uniforms.iris.value=fall(9.84,10.63,t)+smooth(10.85,11.66,t)
  const reset=t>=10.74
  rail(t)
  for (let i=0;i<3;i++) {
    const {body,shards}=plates[i]
    const age=t-breaks[i]
    body.visible=age<0 || reset
    for (const {shard,u,v,vx,vy,vz,rx,ry,rz} of shards) {
      shard.visible=!body.visible
      if (!shard.visible) continue
      const floored=(vy+Math.sqrt(vy*vy+9.6*(v+.002)))/4.8
      const fallTime=Math.min(age,floored)
      const slide = fallTime+Math.min(.4,Math.max(0,age-fallTime))*.26
      shard.position.set(u+vx*slide, Math.max(.02,v+vy*fallTime-2.4*fallTime*fallTime),vz*slide)
      shard.rotation.set(rx*fallTime+smooth(floored,floored+.22,age)*1.15,ry*slide,rz*fallTime)
    }
  }
  frostFront.value = reset ? -1 : lerp(-.55,3.18,smooth(kick-.035,kick+.96,t))
  proof.visible=t>kick+.29 && !reset
  const proofAge=t-kick
  const strike = bell((proofAge-.66)*3.5)
  const proofStrength=smooth(.29,.64,proofAge)*(1.05+1.85*strike)
  sealMat.color.copy(sealColor).multiplyScalar(proofStrength)
  sealEdge.color.copy(rimColor).multiplyScalar(proofStrength*.52)
  edgeLight.visible=strike>.12
  pulse.visible=proofAge>=0 && proofAge<1.6
  pulseRoot.scale.setScalar(.24+1.75*smooth(0,1.62,proofAge))
  pulseMat.opacity=smooth(0,.16,proofAge)*fall(.18,1.55,proofAge)*.48
  renderer.setRenderTarget(target)
  renderer.render(scene,camera)
  renderer.setRenderTarget(null)
  renderer.render(screen,ortho)
}
window.draw(Number(query.get('t') || 0))
