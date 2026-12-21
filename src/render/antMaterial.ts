import { Color, MeshStandardMaterial, type IUniform, type WebGLProgramParametersWithUniforms } from 'three';

export interface AntMaterialUniforms {
  uTime: IUniform<number>;
  uGait: IUniform<number>;
  uRim: IUniform<number>;
  uRimColor: IUniform<Color>;
  uBreath: IUniform<number>;
}

export interface AntMaterial extends MeshStandardMaterial {
  antUniforms: AntMaterialUniforms;
}

const GAIT_PARS = /* glsl */ `
attribute float aPart;
attribute vec3 aPivot;
#ifdef USE_INSTANCING
attribute float instanceGait;
attribute float instanceMove;
#endif
uniform float uTime;
uniform float uGait;
uniform float uBreath;

mat3 rotX(float a) {
  float c = cos(a);
  float s = sin(a);
  return mat3(1.0, 0.0, 0.0, 0.0, c, s, 0.0, -s, c);
}
mat3 rotY(float a) {
  float c = cos(a);
  float s = sin(a);
  return mat3(c, 0.0, -s, 0.0, 1.0, 0.0, s, 0.0, c);
}
mat3 rotZ(float a) {
  float c = cos(a);
  float s = sin(a);
  return mat3(c, s, 0.0, -s, c, 0.0, 0.0, 0.0, 1.0);
}
`;

const GAIT_BODY = /* glsl */ `
{
  float phase = uTime * 9.4;
  float move = 0.0;
#ifdef USE_INSTANCING
  phase += instanceGait;
  move = instanceMove;
#endif
  float idle = 1.0 - move;
  vec3 local = transformed - aPivot;
  float part = aPart;

  if (part > 0.5 && part < 6.5) {
    float slot = part - 1.0;
    float tripod = mod(slot, 2.0) < 0.5 ? 0.0 : 3.14159265;
    if (slot > 1.5 && slot < 3.5) tripod += 3.14159265;
    float swing = sin(phase + tripod);
    float lift = max(0.0, sin(phase + tripod));
    float side = (mod(slot, 2.0) < 0.5) ? -1.0 : 1.0;
    float stride = mix(0.08, 0.46, move);
    local = rotX(swing * stride) * local;
    local = rotZ(side * lift * mix(0.04, 0.16, move)) * local;
    transformed = aPivot + local;
  } else if (part > 6.5 && part < 8.5) {
    float side = part < 7.5 ? -1.0 : 1.0;
    float sway = sin(uTime * 3.1 + side * 0.7 + phase * 0.15);
    local = rotY(side * (0.08 + 0.16 * sway) * mix(0.55, 1.0, idle + move * 0.4)) * local;
    local = rotX(-0.06 * sway) * local;
    transformed = aPivot + local;
  } else if (part > 8.5 && part < 10.5) {
    float chew = 0.04 * sin(uTime * 7.0 + phase);
    float side = part < 9.5 ? -1.0 : 1.0;
    local = rotY(side * chew) * local;
    transformed = aPivot + local;
  } else if (part > 10.5) {
    float pulse = 1.0 + uBreath * (0.035 * sin(uTime * 2.15) + 0.012 * sin(uTime * 4.3));
    transformed = aPivot + (transformed - aPivot) * vec3(pulse, pulse * 1.04, pulse);
  }

  float bob = mix(0.004, 0.016, move) * sin(phase * 2.0);
  float pitch = mix(0.01, 0.045, move) * sin(phase);
  transformed.y += bob * uGait;
  transformed = rotX(pitch * uGait) * transformed;
}
`;

const RIM_PARS = /* glsl */ `
uniform float uRim;
uniform vec3 uRimColor;
`;

const RIM_BODY = /* glsl */ `
{
  float fresnel = pow(1.0 - saturate(dot(normalize(normal), normalize(vViewPosition))), 2.35);
  outgoingLight += uRimColor * fresnel * uRim;
}
`;

function inject(shader: WebGLProgramParametersWithUniforms, uniforms: AntMaterialUniforms): void {
  shader.uniforms.uTime = uniforms.uTime;
  shader.uniforms.uGait = uniforms.uGait;
  shader.uniforms.uRim = uniforms.uRim;
  shader.uniforms.uRimColor = uniforms.uRimColor;
  shader.uniforms.uBreath = uniforms.uBreath;

  shader.vertexShader = shader.vertexShader
    .replace('#include <common>', `#include <common>\n${GAIT_PARS}`)
    .replace('#include <begin_vertex>', `#include <begin_vertex>\n${GAIT_BODY}`);

  shader.fragmentShader = shader.fragmentShader
    .replace('#include <common>', `#include <common>\n${RIM_PARS}`)
    .replace('#include <opaque_fragment>', `${RIM_BODY}\n#include <opaque_fragment>`);
}

export function createChitinMaterial(options: {
  roughness: number;
  metalness: number;
  emissive: number;
  emissiveIntensity: number;
  rim: number;
  gait: number;
  breath: number;
}): AntMaterial {
  const uniforms: AntMaterialUniforms = {
    uTime: { value: 0 },
    uGait: { value: options.gait },
    uRim: { value: options.rim },
    uRimColor: { value: new Color(0xc47848) },
    uBreath: { value: options.breath },
  };
  const material = new MeshStandardMaterial({
    vertexColors: true,
    roughness: options.roughness,
    metalness: options.metalness,
    emissive: options.emissive,
    emissiveIntensity: options.emissiveIntensity,
  }) as AntMaterial;
  material.antUniforms = uniforms;
  material.onBeforeCompile = (shader) => inject(shader, uniforms);
  material.customProgramCacheKey = () => `ant-chitin-${options.breath}-${options.gait}`;
  return material;
}

export function createWorkerMaterial(): AntMaterial {
  return createChitinMaterial({
    roughness: 0.34,
    metalness: 0.16,
    emissive: 0x1c0c08,
    emissiveIntensity: 0.12,
    rim: 0.36,
    gait: 1,
    breath: 0,
  });
}

export function createQueenMaterial(): AntMaterial {
  return createChitinMaterial({
    roughness: 0.28,
    metalness: 0.18,
    emissive: 0x3a160c,
    emissiveIntensity: 0.22,
    rim: 0.5,
    gait: 0.22,
    breath: 1,
  });
}
