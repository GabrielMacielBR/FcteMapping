import type { CharacterSpec } from 'wobnimo';

/** Milton, a capivara-guia do campus da FCTE (UnB Gama): uma capivara de pelúcia gordinha,
    de focinho largo e comprido, orelhinhas redondas e uma laranjinha equilibrada na cabeça. */
export const milton: CharacterSpec = {
  id: 'milton',
  name: 'Milton',
  tagline: 'A plush capybara campus guide with a blunt muzzle, tiny round ears and a little orange balanced on its head',
  accent: '#b9794a',
  frame: { target: 0.46, radius: 0.66 },
  bound: { y: 0.45, radius: 0.62 },
  motion: { hop: 0.1, squash: 1.1, snap: 0.85, talkSquash: 0.4 },
  materials: {
    fur: { color: '#b9794a', f0: 0.03, spec: 0.4, shininess: 20, rim: 1, sheen: 0.7, surface: { kind: 'fur', scale: 95, strength: 0.3, bone: 'head' } },
    bodyFur: { color: '#b9794a', shadeOf: 'fur', f0: 0.03, spec: 0.4, shininess: 20, rim: 1, sheen: 0.7, surface: { kind: 'fur', scale: 95, strength: 0.3 } },
    muzzle: { color: '#8c5c3b', f0: 0.03, spec: 0.45, shininess: 22, rim: 0.9, sheen: 0.6, surface: { kind: 'fur', scale: 120, strength: 0.2, bone: 'head' } },
    paw: { color: '#4a3022', f0: 0.03, spec: 0.4, shininess: 20, rim: 0.7, sheen: 0.5 },
    orange: { color: '#f08a1c', f0: 0.05, spec: 1.2, shininess: 90, rim: 0.6, gloss: 0.6, sss: 0.3, sssColor: '#ffc37a' },
    leaf: { color: '#4f9a3c', f0: 0.04, spec: 0.7, shininess: 50, rim: 0.6, sss: 0.25, sssColor: '#b8f0a0' },
    bead: { color: '#1a1414', f0: 0.06, spec: 2.2, shininess: 400, rim: 0.2, gloss: 1 },
  },
  bones: [
    { name: 'body', pivot: [0, 0, 0], drive: { ry: [['yaw', 0.2]], rz: [['roll', 0.3]] }, wave: { rz: [0.02, 0.5, 0] } },
    { name: 'head', parent: 'body', pivot: [0, 0.46, 0.03], drive: { rx: [['pitch', -0.9]], ry: [['yaw', 0.75]], rz: [['roll', 0.6]] } },
    { name: 'earL', parent: 'head', pivot: [-0.18, 0.3, -0.06], rest: { rz: 0.15 }, jiggle: { axis: [0, 1, 0], length: 0.08, freq: 3.5, damping: 0.2, maxAngle: 0.4 } },
    { name: 'earR', parent: 'head', pivot: [0.18, 0.3, -0.06], rest: { rz: -0.15 }, jiggle: { axis: [0, 1, 0], length: 0.08, freq: 3.5, damping: 0.2, maxAngle: 0.4 } },
    { name: 'yuzu', parent: 'head', pivot: [0, 0.35, -0.02], jiggle: { axis: [0, 1, 0], length: 0.12, freq: 2.6, damping: 0.14, maxAngle: 0.5 } },
    { name: 'armL', parent: 'body', pivot: [-0.2, 0.34, 0.12], rest: { rz: -0.25 }, drive: { rz: [['flap', -1]] } },
    { name: 'armR', parent: 'body', pivot: [0.2, 0.34, 0.12], rest: { rz: 0.25 }, drive: { rz: [['flap', 1]] } },
  ],
  parts: [
    /* a chubby barrel body (world height 0 to ~0.5) */
    { bone: 'body', shape: 'ellipsoid', at: [0, 0.25, 0], radii: [0.29, 0.26, 0.27], material: 'bodyFur' },
    /* short legs and dark paws sitting out front */
    { bone: 'body', shape: 'ellipsoid', at: [-0.14, 0.05, 0.16], radii: [0.08, 0.05, 0.1], blend: 0.05, material: 'paw' },
    { bone: 'body', shape: 'ellipsoid', at: [0.14, 0.05, 0.16], radii: [0.08, 0.05, 0.1], blend: 0.05, material: 'paw' },
    /* little arms with dark hands */
    { bone: 'armL', shape: 'capsule', from: [0, 0, 0], to: [0.02, -0.13, 0.06], radius: 0.055, blend: 0.04, material: 'bodyFur' },
    { bone: 'armR', shape: 'capsule', from: [0, 0, 0], to: [-0.02, -0.13, 0.06], radius: 0.055, blend: 0.04, material: 'bodyFur' },
    { bone: 'armL', shape: 'sphere', at: [0.02, -0.15, 0.07], radius: 0.045, blend: 0.02, material: 'paw' },
    { bone: 'armR', shape: 'sphere', at: [-0.02, -0.15, 0.07], radius: 0.045, blend: 0.02, material: 'paw' },
    /* a big, wide, softly boxy head (world centre ~0.6) */
    { bone: 'head', shape: 'ellipsoid', at: [0, 0.14, 0], radii: [0.27, 0.22, 0.24], blend: 0.1, material: 'fur' },
    /* the capybara muzzle: long, blunt and tall in front ("roman nose"), darker fur */
    { bone: 'head', shape: 'roundBox', at: [0, 0.065, 0.2], half: [0.12, 0.095, 0.11], round: 0.085, blend: 0.08, material: 'muzzle' },
    /* nostrils: two short slits on top of the muzzle front */
    { bone: 'head', shape: 'ellipsoid', at: [-0.045, 0.135, 0.3], radii: [0.02, 0.009, 0.02], op: 'sub', material: 'muzzle' },
    { bone: 'head', shape: 'ellipsoid', at: [0.045, 0.135, 0.3], radii: [0.02, 0.009, 0.02], op: 'sub', material: 'muzzle' },
    /* tiny round ears high on the head */
    { bone: 'earL', shape: 'ellipsoid', at: [0, 0.03, 0], radii: [0.055, 0.055, 0.035], blend: 0.03, material: 'fur' },
    { bone: 'earR', shape: 'ellipsoid', at: [0, 0.03, 0], radii: [0.055, 0.055, 0.035], blend: 0.03, material: 'fur' },
    /* the orange (yuzu) balanced on the head, with a leaf */
    { bone: 'yuzu', shape: 'sphere', at: [0, 0.07, 0], radius: 0.075, material: 'orange' },
    { bone: 'yuzu', shape: 'capsule', from: [0, 0.14, 0], to: [0.005, 0.17, 0], radius: 0.01, blend: 0.01, material: 'leaf' },
    { bone: 'yuzu', shape: 'ellipsoid', at: [0.04, 0.165, 0], radii: [0.045, 0.012, 0.025], rot: [0, 0, 0.4], blend: 0.01, material: 'leaf' },
  ],
  paints: [
    /* a lighter belly */
    { bone: 'body', on: ['bodyFur'], kind: 'ellipse', at: [0, 0.24, 0.1], radii: [0.16, 0.17], color: '#d9a877', soft: 0.3 },
    /* pink cheeks beside the muzzle */
    { bone: 'head', on: ['fur'], kind: 'sphere', at: [-0.2, 0.06, 0.15], radius: 0.05, color: '#ff9a9a', soft: 0.6, opacity: 0.75 },
    { bone: 'head', on: ['fur'], kind: 'sphere', at: [0.2, 0.06, 0.15], radius: 0.05, color: '#ff9a9a', soft: 0.6, opacity: 0.75 },
    /* dark inner ears */
    { bone: 'earL', on: ['fur'], kind: 'ellipse', at: [0, 0.03, 0.01], radii: [0.03, 0.03], color: '#5e3b26', soft: 0.4 },
    { bone: 'earR', on: ['fur'], kind: 'ellipse', at: [0, 0.03, 0.01], radii: [0.03, 0.03], color: '#5e3b26', soft: 0.4 },
    /* the orange's dimpled top */
    { bone: 'yuzu', on: ['orange'], kind: 'sphere', at: [0, 0.145, 0], radius: 0.025, color: '#c96a10', soft: 0.6, opacity: 0.6 },
  ],
  eyes: { kind: 'bead', bone: 'head', at: [[-0.105, 0.215, 0.21], [0.105, 0.215, 0.21]], radii: [0.036, 0.05, 0.022], material: 'bead' },
  face: { kind: 'mouth', bone: 'head', on: ['muzzle'], at: [0, 0.01, 0.31], width: 0.04, color: '#3a2318', tongue: '#ff7d8a' },
  anchors: {
    top: { bone: 'head', at: [0.14, 0.48, 0.05] },
    mouth: { bone: 'head', at: [0, 0.01, 0.34] },
    ear: { bone: 'earL', at: [0, 0.04, 0] },
    feet: { bone: 'root', at: [0, 0.02, 0.18] },
  },
  acting: {
    idle: { armL: { rz: [0, 0.04, 0.5, 0] }, yuzu: { rz: [0, 0.04, 0.6, 0] } },
    thinking: { armR: { rz: 1.4, rx: -1.2, ry: -0.4 }, head: { rz: 0.12 } },
    listening: { earL: { rz: -0.1, rx: -0.3 }, earR: { rz: 0.1, rx: -0.3 }, head: { rz: -0.08 } },
    speaking: { armL: { rz: [-0.2, 0.2, 1.2, 0] }, armR: { rz: [0.2, 0.2, 1.2, 1.4] } },
    sleeping: { head: { rx: 0.25, rz: 0.15 }, earL: { rz: 0.6 }, earR: { rz: -0.6 } },
    working: { armL: { rx: [-0.8, 0.2, 5, 0] }, armR: { rx: [-0.8, 0.2, 5, Math.PI] } },
    error: { earL: { rz: 0.9 }, earR: { rz: -0.9 }, yuzu: { rz: [0, 0.15, 10, 0] } },
    surprised: { armL: { rz: -1.1 }, armR: { rz: 1.1 }, earL: { rx: -0.4 }, earR: { rx: -0.4 } },
    celebrating: { armL: { rz: [-2.2, 0.3, 4, 0] }, armR: { rz: [2.2, 0.3, 4, Math.PI] }, yuzu: { rz: [0, 0.3, 4, 0] } },
    sad: { head: { rx: 0.3 }, earL: { rz: 0.9, rx: 0.3 }, earR: { rz: -0.9, rx: 0.3 } },
    happy: { armL: { rz: [-1.5, 0.3, 3, 0] }, armR: { rz: [1.5, 0.3, 3, 1] }, yuzu: { rz: [0, 0.25, 3, 0] } },
  },
  fx: {
    happy: [{ glyph: 'heart', anchor: 'top', rate: 1.2, velocity: [0, 0.22, 0.04], jitter: 0.1, life: [1, 1.3], size: [0.04, 0.06], color: '#ff86b0' }],
  },
};

export default milton;
