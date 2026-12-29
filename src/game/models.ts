import * as THREE from 'three';
import { EnemyArchetype } from './types';
import {
  ProceduralTexturePack,
  createAircraftHullTextures,
  createBraidedRopeTexture,
} from './textures';
import { batchGroupByMaterial, batchSoldierRig } from './batch';
import {
  createTorsoGeo,
  createPelvisGeo,
  createThighGeo,
  createCalfGeo,
  createUpperArmGeo,
  createForearmGeo,
  createNeckGeo,
  createHeadGeo,
  createBeveledPlateGeo,
  createAssaultPackGeo,
  createHighCutHelmetGeo,
  createCurvedMagGeo,
  createBootGeo,
  createHandGeo,
} from './humanGeometry';

export interface SoldierRig {
  root: THREE.Group;
  bodyPivot: THREE.Group;
  headGroup: THREE.Group;
  torsoGroup: THREE.Group;
  leftLeg: THREE.Group;
  leftKnee: THREE.Group;
  rightLeg: THREE.Group;
  rightKnee: THREE.Group;
  rightArm: THREE.Group;
  rightElbow: THREE.Group;
  leftArm: THREE.Group;
  leftElbow: THREE.Group;
  gunGroup: THREE.Group;
  muzzlePoint: THREE.Object3D;
  flashMeshes: THREE.Mesh[];
  originalColors: Map<THREE.Mesh, number>;
  telegraphLine?: THREE.Line;
}

export interface SwayingTreeHandle {
  group: THREE.Group;
  swayPivot: THREE.Object3D;
  phase: number;
  amplitude: number;
}

function makeMat(color: number, roughness: number, metalness = 0.08): THREE.MeshStandardMaterial {
  return new THREE.MeshStandardMaterial({ color, roughness, metalness });
}

const sharedPropMatCache = new Map<string, THREE.MeshStandardMaterial>();
function makeSharedPropMat(
  color: number,
  roughness: number,
  metalness = 0.08
): THREE.MeshStandardMaterial {
  const key = `${color}|${roughness}|${metalness}`;
  let mat = sharedPropMatCache.get(key);
  if (!mat) {
    mat = new THREE.MeshStandardMaterial({ color, roughness, metalness });
    sharedPropMatCache.set(key, mat);
  }
  return mat;
}

function makeFabricMat(
  color: number,
  map?: THREE.Texture,
  bumpMap?: THREE.Texture,
  roughness = 0.9
): THREE.MeshStandardMaterial {
  const params: THREE.MeshStandardMaterialParameters = {
    color,
    roughness,
    metalness: 0.02,
  };
  if (map) params.map = map;
  if (bumpMap) {
    params.bumpMap = bumpMap;
    params.bumpScale = 0.032;
  }
  return new THREE.MeshStandardMaterial(params);
}

// Lazily built master geometries (cloned per soldier so batchSoldierRig's disposeSources is always safe)
interface HumanGeoCache {
  torsoStd: THREE.BufferGeometry;
  torsoHeavy: THREE.BufferGeometry;
  pelvisStd: THREE.BufferGeometry;
  pelvisHeavy: THREE.BufferGeometry;
  thigh: THREE.BufferGeometry;
  calf: THREE.BufferGeometry;
  upperArm: THREE.BufferGeometry;
  forearm: THREE.BufferGeometry;
  neck: THREE.BufferGeometry;
  head: THREE.BufferGeometry;
  plateStd: THREE.BufferGeometry;
  plateHeavy: THREE.BufferGeometry;
  assaultPack: THREE.BufferGeometry;
  helmet: THREE.BufferGeometry;
  magStanag: THREE.BufferGeometry;
  magAk: THREE.BufferGeometry;
  boot: THREE.BufferGeometry;
  hand: THREE.BufferGeometry;
}
let humanGeoCache: HumanGeoCache | null = null;
function getHumanGeos(): HumanGeoCache {
  if (!humanGeoCache) {
    humanGeoCache = {
      torsoStd: createTorsoGeo(false),
      torsoHeavy: createTorsoGeo(true),
      pelvisStd: createPelvisGeo(false),
      pelvisHeavy: createPelvisGeo(true),
      thigh: createThighGeo(),
      calf: createCalfGeo(),
      upperArm: createUpperArmGeo(),
      forearm: createForearmGeo(),
      neck: createNeckGeo(),
      head: createHeadGeo(),
      plateStd: createBeveledPlateGeo(0.28, 0.31, 0.032),
      plateHeavy: createBeveledPlateGeo(0.33, 0.34, 0.042),
      assaultPack: createAssaultPackGeo(),
      helmet: createHighCutHelmetGeo(),
      magStanag: createCurvedMagGeo(false),
      magAk: createCurvedMagGeo(true),
      boot: createBootGeo(),
      hand: createHandGeo(),
    };
  }
  return humanGeoCache;
}

/**
 * Builds an anatomically sculpted, articulated composite 3D soldier (player operator or enemy archetype).
 * Bottom-center pivot at y = 0 so sculpted boots sit flush on groundHeightAt(x, z).
 */
export function buildSoldierModel(
  role: 'player' | EnemyArchetype,
  contactShadowTex: THREE.CanvasTexture,
  textures?: Pick<
    ProceduralTexturePack,
    'uniformPlayerAlbedo' | 'uniformEnemyAlbedo' | 'fabricBump' | 'fabricNormal'
  >
): SoldierRig {
  const geos = getHumanGeos();
  const root = new THREE.Group();
  const bodyPivot = new THREE.Group();
  root.add(bodyPivot);

  // Palette & athletic build tuned per role for grounded tactical realism & instant silhouette readability
  let uniformColor = 0xffffff; // Player uses OD camo albedo
  let uniformTex: THREE.Texture | undefined = textures?.uniformPlayerAlbedo;
  let vestColor = 0x2a2e26;
  let gearSecondary = 0x3f4034;
  let helmetColor = 0x373e34;
  let skinColor = 0xc2936c;
  let accentColor = 0xbe9e5b; // Coyote/brass tactical trim
  let scale = 1.0;

  if (role === 'rifleman') {
    uniformColor = 0xe6dac9;
    uniformTex = textures?.uniformEnemyAlbedo;
    vestColor = 0x3e3328;
    gearSecondary = 0x584635;
    helmetColor = 0x7e422c; // Desert crimson-brown shemagh
    accentColor = 0xaa3b2f;
  } else if (role === 'flanker') {
    uniformColor = 0x5c6674;
    uniformTex = textures?.uniformEnemyAlbedo;
    vestColor = 0x202328;
    gearSecondary = 0x333742;
    helmetColor = 0x912b25;
    accentColor = 0xd9483b;
    scale = 0.98;
  } else if (role === 'heavy') {
    uniformColor = 0x8d7b6b;
    uniformTex = textures?.uniformEnemyAlbedo;
    vestColor = 0x24272c;
    gearSecondary = 0x3b352d;
    helmetColor = 0x2c3036;
    accentColor = 0xd46a34;
    scale = 1.1;
  } else if (role === 'commander') {
    uniformColor = 0x353942;
    uniformTex = undefined;
    vestColor = 0x4c3c2d;
    gearSecondary = 0x22252b;
    helmetColor = 0x1b1e23;
    accentColor = 0xd94635;
    scale = 1.08;
  }

  bodyPivot.scale.setScalar(scale);

  // High PBR roughness separation (>= 0.25 spread between cloth, nylon, leather, metal, and optics)
  const uniformMat = makeFabricMat(uniformColor, uniformTex, textures?.fabricBump, 0.92);
  if (textures?.fabricNormal) {
    uniformMat.bumpMap = null;
    uniformMat.normalMap = textures.fabricNormal;
    uniformMat.normalScale.set(0.75, 0.75);
  }
  const vestMat = makeFabricMat(vestColor, undefined, textures?.fabricBump, 0.72);
  if (textures?.fabricNormal) {
    vestMat.bumpMap = null;
    vestMat.normalMap = textures.fabricNormal;
    vestMat.normalScale.set(0.9, 0.9);
  }
  const gearMat = makeMat(gearSecondary, 0.64, 0.14);
  const helmetMat = makeMat(
    helmetColor,
    role === 'player' || role === 'heavy' || role === 'commander' ? 0.36 : 0.86,
    role === 'heavy' || role === 'commander' ? 0.32 : 0.06
  );
  const skinMat = makeMat(skinColor, 0.56, 0.02);
  const bootMat = makeMat(0x211d19, 0.44, 0.12);
  const gloveMat = makeMat(0x1b1d1b, 0.52, 0.1);
  const metalMat = makeMat(0x26292e, 0.24, 0.88);
  const gunStockMat = makeMat(role === 'player' ? 0x4f493b : 0x6b4122, 0.54, 0.18);
  const accentMat = makeMat(accentColor, 0.46, 0.2);
  const visorMat = new THREE.MeshStandardMaterial({
    color: role === 'player' ? 0x243b46 : 0x1c2024,
    roughness: 0.08,
    metalness: 0.92,
  });

  const flashMeshes: THREE.Mesh[] = [];
  const originalColors = new Map<THREE.Mesh, number>();
  const register = (mesh: THREE.Mesh, cast = true) => {
    mesh.castShadow = cast;
    mesh.receiveShadow = true;
    flashMeshes.push(mesh);
    if (mesh.material instanceof THREE.MeshStandardMaterial) {
      originalColors.set(mesh, mesh.material.color.getHex());
    }
    return mesh;
  };

  // Contact shadow disc grounded just above floor
  const shadowDisc = new THREE.Mesh(
    new THREE.CircleGeometry(0.56, 22),
    new THREE.MeshBasicMaterial({
      map: contactShadowTex,
      transparent: true,
      opacity: 0.48,
      depthWrite: false,
    })
  );
  shadowDisc.rotation.x = -Math.PI / 2;
  shadowDisc.position.y = 0.022;
  root.add(shadowDisc);

  // ---- Sculpted Anatomical Legs with True Knee Pivots (hip y = 0.90, knee y = -0.42) ----
  const makeLeg = (side: -1 | 1): { hip: THREE.Group; knee: THREE.Group } => {
    const leg = new THREE.Group();
    leg.position.set(side * 0.118, 0.90, 0);

    // Sculpted thigh (quadriceps curve forward, hamstring back)
    const thigh = register(new THREE.Mesh(geos.thigh.clone(), uniformMat));
    leg.add(thigh);

    // Subtle drop-leg holster retention straps (right thigh holster only for player; clean tailored BDU legs elsewhere)
    if (side === 1 && role === 'player') {
      [-0.14, -0.25].forEach((sy) => {
        const tStrap = register(new THREE.Mesh(new THREE.TorusGeometry(0.088, 0.006, 6, 16), gearMat));
        tStrap.rotation.x = Math.PI / 2;
        tStrap.scale.set(0.99, 1.08, 1.0);
        tStrap.position.set(0, sy, -0.002);
        leg.add(tStrap);
      });
    }

    // Side-arm drop-leg holster (right thigh) / contoured cargo pouch (left thigh)
    if (side === 1 && role === 'player') {
      const holster = register(new THREE.Mesh(new THREE.BoxGeometry(0.032, 0.135, 0.088), bootMat));
      holster.position.set(0.082, -0.20, 0.0);
      holster.rotation.set(0.1, 0, -0.06);
      leg.add(holster);
      const pistolGrip = register(new THREE.Mesh(new THREE.BoxGeometry(0.024, 0.062, 0.036), gloveMat));
      pistolGrip.position.set(0.082, -0.132, 0.024);
      pistolGrip.rotation.x = -0.35;
      leg.add(pistolGrip);
    } else {
      const cargo = register(new THREE.Mesh(new THREE.BoxGeometry(0.024, 0.125, 0.095), uniformMat));
      cargo.position.set(side * 0.074, -0.21, 0.004);
      cargo.rotation.z = side * -0.05;
      leg.add(cargo);
    }

    // Articulated Knee & Lower-Leg Pivot
    const knee = new THREE.Group();
    knee.position.set(0, -0.42, 0);
    leg.add(knee);

    // Sculpted knee joint & Crye-style integrated hard knee pad
    const kneeJoint = register(new THREE.Mesh(new THREE.SphereGeometry(0.068, 12, 10), uniformMat));
    kneeJoint.scale.set(0.96, 1.04, 1.02);
    knee.add(kneeJoint);

    const kneePad = register(new THREE.Mesh(new THREE.SphereGeometry(0.064, 12, 10), vestMat));
    kneePad.position.set(0, 0.004, -0.046);
    kneePad.scale.set(1.02, 1.15, 0.56);
    knee.add(kneePad);

    // Sculpted ergonomic Crye/Alta hard-shell knee pad dome with brass retention rivets
    const kneeCap = register(new THREE.Mesh(new THREE.SphereGeometry(0.056, 12, 10), gearMat));
    kneeCap.scale.set(0.95, 1.08, 0.36);
    kneeCap.position.set(0, 0.005, -0.068);
    knee.add(kneeCap);
    [-0.028, 0.028].forEach((rx) => {
      const rv = register(new THREE.Mesh(new THREE.SphereGeometry(0.006, 6, 6), metalMat));
      rv.position.set(rx, 0.032, -0.078);
      knee.add(rv);
    });

    // Subtle knee-pad retention strap blended to trouser tone
    const kStrap = register(new THREE.Mesh(new THREE.TorusGeometry(0.066, 0.0065, 6, 14), gearMat));
    kStrap.rotation.x = Math.PI / 2;
    kStrap.position.set(0, -0.024, 0.006);
    knee.add(kStrap);

    // Sculpted gastrocnemius calf muscle tapering cleanly into slim ankle
    const calf = register(new THREE.Mesh(geos.calf.clone(), uniformMat));
    knee.add(calf);

    // Sculpted tactical combat boot (heel counter, arch, beveled toe box, ankle lacing collar)
    const boot = register(new THREE.Mesh(geos.boot.clone(), bootMat));
    boot.position.set(0, -0.395, -0.042);
    knee.add(boot);

    // Padded ankle cuff collar & contoured gusseted lace tongue
    const bootCollar = register(new THREE.Mesh(new THREE.TorusGeometry(0.06, 0.012, 6, 14), gearMat));
    bootCollar.rotation.x = Math.PI / 2 - 0.14;
    bootCollar.position.set(0, -0.305, -0.004);
    knee.add(bootCollar);
    const bootLace = register(new THREE.Mesh(new THREE.CylinderGeometry(0.024, 0.032, 0.09, 8), gearMat));
    bootLace.scale.set(1.0, 1.0, 0.55);
    bootLace.position.set(0, -0.34, -0.068);
    bootLace.rotation.x = 0.28;
    knee.add(bootLace);

    // Beveled rubber lug sole + rounded toe bumper cap grounded cleanly at y = -0.48
    const soleShape = new THREE.Shape();
    soleShape.moveTo(-0.056, -0.11);
    soleShape.quadraticCurveTo(0, -0.148, 0.056, -0.11);
    soleShape.lineTo(0.052, 0.085);
    soleShape.quadraticCurveTo(0, 0.105, -0.052, 0.085);
    soleShape.closePath();
    const soleGeo = new THREE.ExtrudeGeometry(soleShape, {
      depth: 0.022,
      bevelEnabled: true,
      bevelThickness: 0.004,
      bevelSize: 0.004,
      bevelSegments: 2,
    });
    soleGeo.rotateX(Math.PI / 2);
    const bootSole = register(new THREE.Mesh(soleGeo, gloveMat));
    bootSole.position.set(0, -0.456, -0.044);
    knee.add(bootSole);

    const toeBumper = register(new THREE.Mesh(new THREE.SphereGeometry(0.054, 10, 8), gloveMat));
    toeBumper.scale.set(1.04, 0.65, 1.15);
    toeBumper.position.set(0, -0.435, -0.132);
    knee.add(toeBumper);

    return { hip: leg, knee };
  };

  const leftLegRig = makeLeg(-1);
  const rightLegRig = makeLeg(1);
  const leftLeg = leftLegRig.hip;
  const leftKnee = leftLegRig.knee;
  const rightLeg = rightLegRig.hip;
  const rightKnee = rightLegRig.knee;
  bodyPivot.add(leftLeg, rightLeg);

  // ---- Sculpted Human Torso + Pelvis/Glutes + Beveled Plate Carrier + Ergonomic Assault Pack ----
  const torsoGroup = new THREE.Group();
  torsoGroup.position.set(0, 0.90, 0);
  bodyPivot.add(torsoGroup);

  const isHeavy = role === 'heavy';
  const pelvis = register(
    new THREE.Mesh((isHeavy ? geos.pelvisHeavy : geos.pelvisStd).clone(), uniformMat)
  );
  torsoGroup.add(pelvis);

  // Sculpted athletic V-taper torso with spine groove, scapulae, pectorals & sloped traps
  const chest = register(
    new THREE.Mesh((isHeavy ? geos.torsoHeavy : geos.torsoStd).clone(), uniformMat)
  );
  torsoGroup.add(chest);

  // Tactical padded battle belt contouring tightly around iliac waist
  const belt = register(new THREE.Mesh(new THREE.TorusGeometry(0.152 * (isHeavy ? 1.09 : 1.0), 0.022, 8, 22), bootMat));
  belt.rotation.x = Math.PI / 2;
  belt.scale.set(1.04, 0.72, 1.0);
  belt.position.set(0, 0.138, 0.004);
  torsoGroup.add(belt);

  const beltBuckle = register(new THREE.Mesh(new THREE.BoxGeometry(0.068, 0.054, 0.026), metalMat));
  beltBuckle.position.set(0, 0.138, -0.146);
  torsoGroup.add(beltBuckle);

  // Rear dump pouch on battle belt + hip IFAK & mag pouches
  const dumpPouch = register(new THREE.Mesh(new THREE.BoxGeometry(0.14, 0.095, 0.042), vestMat));
  dumpPouch.position.set(0, 0.115, 0.148);
  dumpPouch.rotation.x = -0.14;
  torsoGroup.add(dumpPouch);

  [-0.195, 0.195].forEach((sx) => {
    const sidePouch = register(new THREE.Mesh(new THREE.BoxGeometry(0.056, 0.105, 0.115), vestMat));
    sidePouch.position.set(sx, 0.148, 0.012);
    torsoGroup.add(sidePouch);
  });

  // Shooter-cut beveled SAPI ceramic armor plates (front & back!)
  const plateGeo = isHeavy ? geos.plateHeavy : geos.plateStd;
  const frontPlate = register(new THREE.Mesh(plateGeo.clone(), vestMat));
  frontPlate.position.set(0, 0.39, -0.148);
  frontPlate.rotation.x = 0.06;
  torsoGroup.add(frontPlate);

  const backPlate = register(new THREE.Mesh(plateGeo.clone(), vestMat));
  backPlate.position.set(0, 0.395, 0.132);
  backPlate.rotation.x = -0.04;
  torsoGroup.add(backPlate);

  // Contoured side cummerbund hugging ribs
  const cummerbund = register(new THREE.Mesh(new THREE.TorusGeometry(0.168 * (isHeavy ? 1.1 : 1.0), 0.032, 6, 20), vestMat));
  cummerbund.rotation.x = Math.PI / 2;
  cummerbund.scale.set(1.08, 0.72, 1.0);
  cummerbund.position.set(0, 0.30, -0.004);
  torsoGroup.add(cummerbund);

  // Shoulder armor harness straps curving over sculpted trapezius
  [-0.115, 0.115].forEach((sx) => {
    const strapCurve = new THREE.CatmullRomCurve3([
      new THREE.Vector3(sx, 0.51, -0.14),
      new THREE.Vector3(sx * 1.04, 0.585, -0.01),
      new THREE.Vector3(sx, 0.51, 0.125),
    ]);
    const strap = register(new THREE.Mesh(new THREE.TubeGeometry(strapCurve, 10, 0.028, 6, false), vestMat));
    torsoGroup.add(strap);
  });

  // Triple front STANAG/AK magazine pouches + MOLLE strips + grenade
  [-0.088, 0, 0.088].forEach((px) => {
    const pouch = register(new THREE.Mesh(new THREE.BoxGeometry(0.074, 0.122, 0.056), accentMat));
    pouch.position.set(px, 0.28, -0.188);
    torsoGroup.add(pouch);
  });
  [0.41, 0.465].forEach((my) => {
    const molle = register(new THREE.Mesh(new THREE.BoxGeometry(isHeavy ? 0.27 : 0.23, 0.018, 0.018), bootMat));
    molle.position.set(0, my, -0.184);
    torsoGroup.add(molle);
  });
  const nadePouch = register(new THREE.Mesh(new THREE.CylinderGeometry(0.028, 0.028, 0.092, 10), gearMat));
  nadePouch.position.set(-0.14, 0.43, -0.175);
  torsoGroup.add(nadePouch);

  // Diagonal curved tactical rifle sling wrapping cleanly across torso
  const slingCurve = new THREE.CatmullRomCurve3([
    new THREE.Vector3(-0.14, 0.55, 0.02),
    new THREE.Vector3(-0.08, 0.44, -0.205),
    new THREE.Vector3(0.08, 0.27, -0.21),
    new THREE.Vector3(0.20, 0.26, -0.06),
  ]);
  const sling = register(new THREE.Mesh(new THREE.TubeGeometry(slingCurve, 12, 0.014, 5, false), bootMat));
  torsoGroup.add(sling);

  // ---- Contoured Third-Person Hero Back Silhouette (Assault Pack + Hydration Tube + Bedroll) ----
  const packMain = register(new THREE.Mesh(geos.assaultPack.clone(), vestMat));
  packMain.position.set(0, 0.395, 0.208);
  packMain.rotation.x = -0.04;
  torsoGroup.add(packMain);

  // Secondary lower rounded admin pouch + subtle glowing tactical chemlight on assault pack
  const packPocketGeo = new THREE.ExtrudeGeometry(
    (() => {
      const s = new THREE.Shape();
      s.moveTo(-0.072, -0.046);
      s.quadraticCurveTo(0, -0.056, 0.072, -0.046);
      s.quadraticCurveTo(0.088, 0, 0.072, 0.046);
      s.quadraticCurveTo(0, 0.056, -0.072, 0.046);
      s.quadraticCurveTo(-0.088, 0, -0.072, -0.046);
      return s;
    })(),
    { depth: 0.026, bevelEnabled: true, bevelThickness: 0.01, bevelSize: 0.008, bevelSegments: 2 }
  );
  packPocketGeo.translate(0, 0, -0.013);
  const packPocket = register(new THREE.Mesh(packPocketGeo, vestMat));
  packPocket.position.set(0, 0.315, 0.258);
  torsoGroup.add(packPocket);

  if (role === 'player') {
    const chem = new THREE.Mesh(
      new THREE.CylinderGeometry(0.007, 0.007, 0.08, 6),
      new THREE.MeshStandardMaterial({
        color: 0xffe48f,
        emissive: 0xffb830,
        emissiveIntensity: 1.9,
        roughness: 0.25,
      })
    );
    chem.position.set(-0.098, 0.435, 0.268);
    chem.rotation.z = 0.14;
    torsoGroup.add(chem);
  }

  // Rolled tactical poncho/mat strapped under the pack with end caps
  const bedroll = register(new THREE.Mesh(new THREE.CylinderGeometry(0.048, 0.048, 0.28, 14), gearMat));
  bedroll.rotation.z = Math.PI / 2;
  bedroll.position.set(0, 0.21, 0.218);
  torsoGroup.add(bedroll);

  // Vertical compression straps with metallic buckles
  [-0.08, 0.08].forEach((px) => {
    const pStrap = register(new THREE.Mesh(new THREE.BoxGeometry(0.02, 0.33, 0.018), bootMat));
    pStrap.position.set(px, 0.395, 0.285);
    torsoGroup.add(pStrap);
    const buckle = register(new THREE.Mesh(new THREE.BoxGeometry(0.028, 0.022, 0.024), metalMat));
    buckle.position.set(px, 0.45, 0.292);
    torsoGroup.add(buckle);
  });

  // Back shoulder morale patch for operator readability
  if (role === 'player') {
    const patch = register(new THREE.Mesh(new THREE.BoxGeometry(0.088, 0.046, 0.016), accentMat));
    patch.position.set(0, 0.475, 0.285);
    torsoGroup.add(patch);
  }

  // Coiled radio / hydration tube arcing naturally from backpack over left shoulder
  const tubeCurve = new THREE.CatmullRomCurve3([
    new THREE.Vector3(-0.095, 0.56, 0.215),
    new THREE.Vector3(-0.145, 0.61, 0.06),
    new THREE.Vector3(-0.135, 0.56, -0.10),
    new THREE.Vector3(-0.11, 0.43, -0.18),
  ]);
  const hydroTube = register(new THREE.Mesh(new THREE.TubeGeometry(tubeCurve, 12, 0.011, 6, false), bootMat));
  torsoGroup.add(hydroTube);

  // Radio whip antenna on player & commander
  if (role === 'commander' || role === 'player') {
    const antH = role === 'commander' ? 0.64 : 0.36;
    const ant = register(new THREE.Mesh(new THREE.CylinderGeometry(0.006, 0.011, antH, 6), metalMat));
    ant.position.set(0.118, 0.57 + antH / 2, 0.215);
    ant.rotation.z = -0.07;
    torsoGroup.add(ant);
  }

  // ---- Sculpted Human Head + Tapered Neck + High-Cut FAST Helmet / Shemagh + Dual NVGs ----
  const headGroup = new THREE.Group();
  headGroup.position.set(0, 0.62, 0);
  torsoGroup.add(headGroup);

  const neck = register(new THREE.Mesh(geos.neck.clone(), skinMat));
  headGroup.add(neck);

  // Sculpted human cranium with jaw, chin, cheekbones & brow ridge
  const head = register(new THREE.Mesh(geos.head.clone(), skinMat));
  headGroup.add(head);

  // Sculpted nose bridge & ears for close-up / side-angle human realism
  const nose = register(new THREE.Mesh(new THREE.BoxGeometry(0.024, 0.052, 0.036), skinMat));
  nose.position.set(0, 0.175, -0.125);
  nose.rotation.x = 0.22;
  headGroup.add(nose);

  [-0.106, 0.106].forEach((ex) => {
    const ear = register(new THREE.Mesh(new THREE.SphereGeometry(0.024, 8, 8), skinMat));
    ear.scale.set(0.45, 1.15, 0.72);
    ear.position.set(ex, 0.185, 0.002);
    headGroup.add(ear);
  });

  if (role === 'player' || role === 'heavy' || role === 'commander') {
    // Fitted balaclava neck gaiter sealing lower jaw & rear neck cleanly
    const gaiter = register(new THREE.Mesh(new THREE.CylinderGeometry(0.095, 0.112, 0.135, 16), vestMat));
    gaiter.scale.set(0.96, 1.0, 1.05);
    gaiter.position.set(0, 0.088, 0.006);
    headGroup.add(gaiter);

    // High-cut Ops-Core FAST ballistic helmet shell
    const helmet = register(new THREE.Mesh(geos.helmet.clone(), helmetMat));
    headGroup.add(helmet);

    // Matte ballistic rim edge lip
    const brim = register(new THREE.Mesh(new THREE.TorusGeometry(0.13, 0.01, 6, 22), bootMat));
    brim.rotation.x = Math.PI / 2 - 0.06;
    brim.scale.set(0.99, 1.15, 1.0);
    brim.position.set(0, 0.175, 0.016);
    headGroup.add(brim);

    // Rear helmet battery counterweight pouch & IR strobe (sleek & shell-matched)
    const rearCounter = register(new THREE.Mesh(new THREE.BoxGeometry(0.095, 0.056, 0.036), helmetMat));
    rearCounter.position.set(0, 0.188, 0.152);
    headGroup.add(rearCounter);

    const irTab = register(new THREE.Mesh(new THREE.BoxGeometry(0.048, 0.024, 0.012), accentMat));
    irTab.position.set(0, 0.258, 0.155);
    headGroup.add(irTab);

    const strobe = register(new THREE.Mesh(new THREE.BoxGeometry(0.036, 0.02, 0.048), gearMat));
    strobe.position.set(0, 0.354, 0.036);
    headGroup.add(strobe);

    // NVG shroud + flipped-up dual-tube PVS-31 night-vision goggles on player/commander
    const nvgMount = register(new THREE.Mesh(new THREE.BoxGeometry(0.058, 0.052, 0.034), metalMat));
    nvgMount.position.set(0, 0.258, -0.14);
    headGroup.add(nvgMount);

    if (role === 'player' || role === 'commander') {
      const nvgArm = register(new THREE.Mesh(new THREE.BoxGeometry(0.032, 0.022, 0.056), metalMat));
      nvgArm.position.set(0, 0.285, -0.166);
      nvgArm.rotation.x = -0.35;
      headGroup.add(nvgArm);
      [-0.03, 0.03].forEach((nx) => {
        const tube = register(new THREE.Mesh(new THREE.CylinderGeometry(0.017, 0.019, 0.078, 10), gloveMat));
        tube.rotation.x = Math.PI / 2 - 0.55;
        tube.position.set(nx, 0.322, -0.175);
        headGroup.add(tube);
        const lens = register(new THREE.Mesh(new THREE.CylinderGeometry(0.013, 0.013, 0.012, 8), visorMat));
        lens.rotation.x = Math.PI / 2 - 0.55;
        lens.position.set(nx, 0.34, -0.208);
        headGroup.add(lens);
      });
    }

    // Side ARC accessory rails + mounted mini LED task light
    [-0.128, 0.128].forEach((rx) => {
      const railBar = register(new THREE.Mesh(new THREE.BoxGeometry(0.016, 0.022, 0.128), metalMat));
      railBar.position.set(rx, 0.222, -0.014);
      headGroup.add(railBar);
    });
    const helmLight = register(new THREE.Mesh(new THREE.CylinderGeometry(0.011, 0.011, 0.055, 8), metalMat));
    helmLight.rotation.x = Math.PI / 2;
    helmLight.position.set(0.14, 0.228, -0.052);
    headGroup.add(helmLight);

    // Tactical headset ear cups + boom mic + chin strap
    [-0.118, 0.118].forEach((ex) => {
      const cup = register(new THREE.Mesh(new THREE.CylinderGeometry(0.038, 0.038, 0.034, 12), bootMat));
      cup.rotation.z = Math.PI / 2;
      cup.position.set(ex, 0.178, 0.008);
      headGroup.add(cup);
      const chinStrap = register(new THREE.Mesh(new THREE.BoxGeometry(0.011, 0.095, 0.014), gearMat));
      chinStrap.position.set(ex * 0.72, 0.114, -0.044);
      chinStrap.rotation.z = ex > 0 ? 0.34 : -0.34;
      headGroup.add(chinStrap);
    });
    const boomMic = register(new THREE.Mesh(new THREE.CylinderGeometry(0.005, 0.005, 0.105, 6), metalMat));
    boomMic.rotation.z = Math.PI / 2;
    boomMic.rotation.y = 0.55;
    boomMic.position.set(-0.08, 0.145, -0.102);
    headGroup.add(boomMic);

    // Wrap-around glossy tactical goggles/visor
    const visor = register(
      new THREE.Mesh(
        new THREE.CylinderGeometry(0.114, 0.112, 0.05, 16, 1, false, Math.PI * 0.7, Math.PI * 0.6),
        visorMat
      )
    );
    visor.position.set(0, 0.205, -0.022);
    headGroup.add(visor);
    const visorFrame = register(
      new THREE.Mesh(
        new THREE.CylinderGeometry(0.118, 0.116, 0.012, 16, 1, false, Math.PI * 0.69, Math.PI * 0.62),
        bootMat
      )
    );
    visorFrame.position.set(0, 0.232, -0.022);
    headGroup.add(visorFrame);
  } else {
    // Draped desert shemagh/headwrap & face scarf for authentic insurgent silhouette
    const cap = register(new THREE.Mesh(geos.helmet.clone(), helmetMat));
    cap.scale.set(1.02, 0.96, 1.0);
    cap.position.set(0, 0.005, 0);
    headGroup.add(cap);

    const headBand = register(new THREE.Mesh(new THREE.TorusGeometry(0.125, 0.022, 8, 18), accentMat));
    headBand.rotation.x = Math.PI / 2;
    headBand.scale.set(0.98, 1.12, 1.0);
    headBand.position.set(0, 0.246, 0.008);
    headGroup.add(headBand);

    const mask = register(new THREE.Mesh(new THREE.CylinderGeometry(0.108, 0.132, 0.13, 14), helmetMat));
    mask.scale.set(0.98, 1.0, 1.06);
    mask.position.set(0, 0.122, 0.002);
    headGroup.add(mask);

    // Draped tail of shemagh over back neck
    const tail = register(new THREE.Mesh(new THREE.BoxGeometry(0.16, 0.14, 0.045), helmetMat));
    tail.position.set(0, 0.105, 0.125);
    tail.rotation.x = 0.22;
    headGroup.add(tail);

    // Recessed brow shadow band
    const brow = register(new THREE.Mesh(new THREE.BoxGeometry(0.148, 0.024, 0.036), bootMat));
    brow.position.set(0, 0.205, -0.118);
    headGroup.add(brow);
  }

  // ---- Sculpted Articulated Arms, Elbows & Gloved Human Hands (forward is -Z) ----
  const rightArm = new THREE.Group();
  rightArm.position.set(0.236, 0.514, 0);
  torsoGroup.add(rightArm);

  // Tapered deltoid shoulder tucked smoothly into torso trapezius slope
  const rShoulder = register(new THREE.Mesh(new THREE.SphereGeometry(0.068, 12, 10), uniformMat));
  rShoulder.scale.set(0.84, 0.90, 0.96);
  rShoulder.position.set(-0.012, -0.008, 0);
  rightArm.add(rShoulder);

  const rPatch = register(new THREE.Mesh(new THREE.BoxGeometry(0.014, 0.056, 0.048), accentMat));
  rPatch.position.set(0.058, -0.04, 0);
  rightArm.add(rPatch);

  const rUpper = register(new THREE.Mesh(geos.upperArm.clone(), uniformMat));
  rUpper.position.set(0.008, -0.115, -0.055);
  rUpper.rotation.x = 0.85;
  rightArm.add(rUpper);

  const rightElbow = new THREE.Group();
  rightElbow.position.set(0.004, -0.188, -0.152);
  rightArm.add(rightElbow);

  const rElbowPad = register(new THREE.Mesh(new THREE.SphereGeometry(0.054, 10, 8), vestMat));
  rightElbow.add(rElbowPad);

  const rFore = register(new THREE.Mesh(geos.forearm.clone(), uniformMat));
  rFore.position.set(-0.024, 0.012, -0.112);
  rFore.rotation.x = 1.48;
  rightElbow.add(rFore);

  const rHand = register(new THREE.Mesh(geos.hand.clone(), gloveMat));
  rHand.rotation.x = Math.PI / 2 - 0.12;
  rHand.position.set(-0.038, 0.022, -0.232);
  rightElbow.add(rHand);

  const rThumb = register(new THREE.Mesh(new THREE.CapsuleGeometry(0.012, 0.032, 4, 6), gloveMat));
  rThumb.position.set(-0.068, 0.035, -0.22);
  rThumb.rotation.z = 0.6;
  rightElbow.add(rThumb);

  const rKnuckle = register(new THREE.Mesh(new THREE.BoxGeometry(0.062, 0.022, 0.034), metalMat));
  rKnuckle.position.set(-0.038, 0.046, -0.236);
  rightElbow.add(rKnuckle);

  const leftArm = new THREE.Group();
  leftArm.position.set(-0.236, 0.514, 0);
  torsoGroup.add(leftArm);

  const lShoulder = register(new THREE.Mesh(new THREE.SphereGeometry(0.068, 12, 10), uniformMat));
  lShoulder.scale.set(0.84, 0.90, 0.96);
  lShoulder.position.set(0.012, -0.008, 0);
  leftArm.add(lShoulder);

  const lPatch = register(new THREE.Mesh(new THREE.BoxGeometry(0.014, 0.056, 0.048), accentMat));
  lPatch.position.set(-0.058, -0.04, 0);
  leftArm.add(lPatch);

  const lUpper = register(new THREE.Mesh(geos.upperArm.clone(), uniformMat));
  lUpper.position.set(0.04, -0.115, -0.082);
  lUpper.rotation.x = 0.92;
  lUpper.rotation.z = 0.28;
  leftArm.add(lUpper);

  const leftElbow = new THREE.Group();
  leftElbow.position.set(0.102, -0.168, -0.192);
  leftArm.add(leftElbow);

  const lElbowPad = register(new THREE.Mesh(new THREE.SphereGeometry(0.052, 10, 8), vestMat));
  leftElbow.add(lElbowPad);

  const lFore = register(new THREE.Mesh(geos.forearm.clone(), uniformMat));
  lFore.position.set(0.092, 0.005, -0.125);
  lFore.rotation.x = 1.5;
  lFore.rotation.z = 0.55;
  leftElbow.add(lFore);

  // Tactical GPS wristwatch cuff on left wrist
  const watchCuff = register(new THREE.Mesh(new THREE.CylinderGeometry(0.048, 0.048, 0.04, 12), bootMat));
  watchCuff.position.set(0.162, 0.005, -0.222);
  watchCuff.rotation.x = 1.5;
  watchCuff.rotation.z = 0.55;
  leftElbow.add(watchCuff);

  const lHand = register(new THREE.Mesh(geos.hand.clone(), gloveMat));
  lHand.rotation.x = Math.PI / 2 - 0.1;
  lHand.rotation.z = -0.35;
  lHand.position.set(0.188, 0.006, -0.268);
  leftElbow.add(lHand);

  const lThumb = register(new THREE.Mesh(new THREE.CapsuleGeometry(0.012, 0.032, 4, 6), gloveMat));
  lThumb.position.set(0.214, 0.022, -0.258);
  lThumb.rotation.z = -0.55;
  leftElbow.add(lThumb);

  const lKnuckle = register(new THREE.Mesh(new THREE.BoxGeometry(0.062, 0.022, 0.034), metalMat));
  lKnuckle.position.set(0.188, 0.03, -0.272);
  leftElbow.add(lKnuckle);

  // ---- High-Detail Composite Tactical Rifle (Curved Magazine, Foregrip, EOTech Optic, Suppressor) ----
  const gunGroup = new THREE.Group();
  gunGroup.position.set(-0.042, -0.14, -0.38);
  rightArm.add(gunGroup);

  const gunStock = register(new THREE.Mesh(new THREE.BoxGeometry(0.044, 0.088, 0.21), gunStockMat));
  gunStock.position.set(0, -0.012, 0.21);
  gunGroup.add(gunStock);

  const buttPad = register(new THREE.Mesh(new THREE.BoxGeometry(0.048, 0.108, 0.026), gloveMat));
  buttPad.position.set(0, -0.012, 0.32);
  gunGroup.add(buttPad);

  const pistolGrip = register(new THREE.Mesh(new THREE.BoxGeometry(0.034, 0.098, 0.044), gloveMat));
  pistolGrip.position.set(0, -0.078, 0.06);
  pistolGrip.rotation.x = 0.3;
  gunGroup.add(pistolGrip);

  const receiver = register(new THREE.Mesh(new THREE.BoxGeometry(0.052, 0.094, 0.32), metalMat));
  receiver.position.set(0, 0.01, -0.01);
  gunGroup.add(receiver);

  const rail = register(new THREE.Mesh(new THREE.BoxGeometry(0.036, 0.02, 0.46), metalMat));
  rail.position.set(0, 0.062, -0.11);
  gunGroup.add(rail);

  const handguardLen = role === 'heavy' ? 0.34 : 0.26;
  const handguard = register(new THREE.Mesh(new THREE.BoxGeometry(0.048, 0.066, handguardLen), gunStockMat));
  handguard.position.set(0, 0.01, -0.26);
  gunGroup.add(handguard);

  // Vertical tactical foregrip under handguard
  const foreGrip = register(new THREE.Mesh(new THREE.CylinderGeometry(0.015, 0.017, 0.09, 8), gloveMat));
  foreGrip.position.set(0, -0.064, -0.29);
  gunGroup.add(foreGrip);

  const barrelLen = role === 'heavy' ? 0.40 : 0.31;
  const barrel = register(new THREE.Mesh(new THREE.CylinderGeometry(0.013, 0.015, barrelLen, 10), metalMat));
  barrel.rotation.x = Math.PI / 2;
  barrel.position.set(0, 0.02, -0.47);
  gunGroup.add(barrel);

  // Fluted suppressor with knurled locking collar for player operator & commander
  if (role === 'player' || role === 'commander') {
    const suppCollar = register(new THREE.Mesh(new THREE.CylinderGeometry(0.024, 0.024, 0.026, 12), metalMat));
    suppCollar.rotation.x = Math.PI / 2;
    suppCollar.position.set(0, 0.02, -0.555);
    gunGroup.add(suppCollar);
    const supp = register(new THREE.Mesh(new THREE.CylinderGeometry(0.021, 0.022, 0.145, 14), gloveMat));
    supp.rotation.x = Math.PI / 2;
    supp.position.set(0, 0.02, -0.632);
    gunGroup.add(supp);
  }

  // Sculpted curved magazine (STANAG for player/commander, AK banana curve for militants)
  const magazine = register(
    new THREE.Mesh(
      (role === 'player' || role === 'commander' ? geos.magStanag : geos.magAk).clone(),
      metalMat
    )
  );
  magazine.position.set(0, -0.105, -0.075);
  gunGroup.add(magazine);

  if (role === 'player' || role === 'commander') {
    // Detailed EOTech holographic sight hood with recessed clear glass window & elevation turret
    const opticBase = register(new THREE.Mesh(new THREE.BoxGeometry(0.044, 0.022, 0.115), metalMat));
    opticBase.position.set(0, 0.078, 0.01);
    gunGroup.add(opticBase);
    [-0.02, 0.02].forEach((ox) => {
      const sideWall = register(new THREE.Mesh(new THREE.BoxGeometry(0.008, 0.044, 0.095), metalMat));
      sideWall.position.set(ox, 0.105, 0.015);
      gunGroup.add(sideWall);
    });
    const opticTop = register(new THREE.Mesh(new THREE.BoxGeometry(0.048, 0.008, 0.095), metalMat));
    opticTop.position.set(0, 0.125, 0.015);
    gunGroup.add(opticTop);
    const opticLens = register(new THREE.Mesh(new THREE.BoxGeometry(0.032, 0.032, 0.006), visorMat));
    opticLens.position.set(0, 0.104, 0.056);
    gunGroup.add(opticLens);
    const redDot = new THREE.Mesh(
      new THREE.SphereGeometry(0.0045, 6, 6),
      new THREE.MeshBasicMaterial({ color: 0xff3b2f })
    );
    redDot.position.set(0, 0.104, 0.058);
    gunGroup.add(redDot);

    // Tactical AN/PEQ-15 dual-lens laser module & beveled cheek riser
    const peq = register(new THREE.Mesh(new THREE.BoxGeometry(0.042, 0.028, 0.088), gloveMat));
    peq.position.set(0.022, 0.068, -0.29);
    gunGroup.add(peq);
    [-0.008, 0.01].forEach((lx) => {
      const lens = register(new THREE.Mesh(new THREE.CylinderGeometry(0.005, 0.005, 0.01, 8), visorMat));
      lens.rotation.x = Math.PI / 2;
      lens.position.set(0.022 + lx, 0.068, -0.336);
      gunGroup.add(lens);
    });

    const cheekRiser = register(new THREE.Mesh(new THREE.CylinderGeometry(0.024, 0.024, 0.125, 8), gloveMat));
    cheekRiser.rotation.x = Math.PI / 2;
    cheekRiser.scale.set(1.0, 0.58, 1.0);
    cheekRiser.position.set(0, 0.044, 0.215);
    gunGroup.add(cheekRiser);
  }

  const chargingHandle = register(new THREE.Mesh(new THREE.BoxGeometry(0.068, 0.016, 0.024), metalMat));
  chargingHandle.position.set(0, 0.046, 0.095);
  gunGroup.add(chargingHandle);

  const muzzlePoint = new THREE.Object3D();
  muzzlePoint.position.set(0, 0.02, role === 'heavy' ? -0.71 : -0.70);
  gunGroup.add(muzzlePoint);

  // Subtle enemy laser telegraph line (shown only during pre-shot windup)
  let telegraphLine: THREE.Line | undefined;
  if (role !== 'player') {
    const lineGeo = new THREE.BufferGeometry().setFromPoints([
      new THREE.Vector3(0, 0, 0),
      new THREE.Vector3(0, 0, -1),
    ]);
    const lineMat = new THREE.LineBasicMaterial({
      color: 0xff4538,
      transparent: true,
      opacity: 0.78,
    });
    telegraphLine = new THREE.Line(lineGeo, lineMat);
    telegraphLine.visible = false;
    muzzlePoint.add(telegraphLine);
  }

  // Batch static sub-parts inside each articulated limb pivot while keeping
  // joints, muzzlePoint, telegraphLine, and shadowDisc dynamic.
  const skip = new Set<THREE.Object3D>([shadowDisc, muzzlePoint]);
  if (telegraphLine) skip.add(telegraphLine);
  const batchedMeshes = batchSoldierRig(
    root,
    [
      leftLeg,
      leftKnee,
      rightLeg,
      rightKnee,
      torsoGroup,
      headGroup,
      rightArm,
      rightElbow,
      leftArm,
      leftElbow,
      gunGroup,
    ],
    skip
  );
  const finalFlashMeshes = batchedMeshes.length > 0 ? batchedMeshes : flashMeshes;
  const finalOriginalColors = new Map<THREE.Mesh, number>();
  for (const m of finalFlashMeshes) {
    if (m.material instanceof THREE.MeshStandardMaterial) {
      finalOriginalColors.set(m, m.material.color.getHex());
    }
  }

  return {
    root,
    bodyPivot,
    headGroup,
    torsoGroup,
    leftLeg,
    leftKnee,
    rightLeg,
    rightKnee,
    rightArm,
    rightElbow,
    leftArm,
    leftElbow,
    gunGroup,
    muzzlePoint,
    flashMeshes: finalFlashMeshes,
    originalColors: finalOriginalColors,
    telegraphLine,
  };
}

const palmMatCache = new WeakMap<
  object,
  {
    trunkMat: THREE.MeshStandardMaterial;
    frondMatA: THREE.MeshStandardMaterial;
    frondMatB: THREE.MeshStandardMaterial;
    bulbGeo: THREE.SphereGeometry;
    bulbMat: THREE.MeshStandardMaterial;
    dateGeo: THREE.SphereGeometry;
    dateMat: THREE.MeshStandardMaterial;
    frondGeo: THREE.PlaneGeometry;
  }
>();

function getPalmAssets(
  textures: Pick<ProceduralTexturePack, 'barkAlbedo' | 'barkBump' | 'palmFrondAlbedo'>
) {
  let cached = palmMatCache.get(textures.palmFrondAlbedo);
  if (!cached) {
    const trunkMat = new THREE.MeshStandardMaterial({
      color: 0xffffff,
      map: textures.barkAlbedo,
      bumpMap: textures.barkBump,
      bumpScale: 0.08,
      roughness: 0.92,
      metalness: 0.02,
    });
    const frondMatA = new THREE.MeshStandardMaterial({
      color: 0xffffff,
      map: textures.palmFrondAlbedo,
      alphaTest: 0.42,
      side: THREE.DoubleSide,
      roughness: 0.78,
      metalness: 0.02,
    });
    const frondMatB = frondMatA.clone();
    frondMatB.color.setHex(0xdbe0ba);

    const frondLen = 3.85;
    const frondW = 1.42;
    const frondGeo = new THREE.PlaneGeometry(frondLen, frondW, 8, 2);
    const fPos = frondGeo.attributes.position;
    for (let i = 0; i < fPos.count; i++) {
      const fx = fPos.getX(i) + frondLen / 2;
      const fz = fPos.getY(i);
      const u = fx / frondLen;
      const archY = Math.sin(u * Math.PI * 0.78) * 1.15 - u * u * 1.75;
      const vFold = Math.abs(fz) * -0.14;
      fPos.setXYZ(i, fx, archY + vFold, fz);
    }
    frondGeo.computeVertexNormals();

    cached = {
      trunkMat,
      frondMatA,
      frondMatB,
      bulbGeo: new THREE.SphereGeometry(0.36, 10, 8),
      bulbMat: makeMat(0x523b24, 0.94, 0.02),
      dateGeo: new THREE.SphereGeometry(0.18, 7, 6),
      dateMat: makeMat(0x9a6424, 0.68, 0.05),
      frondGeo,
    };
    palmMatCache.set(textures.palmFrondAlbedo, cached);
  }
  return cached;
}

/**
 * Composite desert date palm tree with curved ringed trunk, date clusters,
 * and arching serrated fronds (alpha-cutout blades). Grounded at y = 0.
 */
export function buildPalmTree(
  textures: Pick<ProceduralTexturePack, 'barkAlbedo' | 'barkBump' | 'palmFrondAlbedo'>,
  height = 8.4,
  leanX = 0.9,
  leanZ = 0.35,
  phase = 0
): SwayingTreeHandle {
  const group = new THREE.Group();
  const { trunkMat, frondMatA, frondMatB, bulbGeo, bulbMat, dateGeo, dateMat, frondGeo } =
    getPalmAssets(textures);

  const curve = new THREE.CatmullRomCurve3([
    new THREE.Vector3(0, 0, 0),
    new THREE.Vector3(leanX * 0.25, height * 0.33, leanZ * 0.25),
    new THREE.Vector3(leanX * 0.72, height * 0.7, leanZ * 0.72),
    new THREE.Vector3(leanX, height, leanZ),
  ]);

  const trunkGeo = new THREE.TubeGeometry(curve, 12, 0.26, 8, false);
  // Subtle natural taper from wider flared base to slimmer crown
  const posAttr = trunkGeo.attributes.position;
  const centerPt = new THREE.Vector3();
  const v = new THREE.Vector3();
  for (let i = 0; i < posAttr.count; i++) {
    const ringIdx = Math.floor(i / 9);
    const t = ringIdx / 12;
    curve.getPointAt(Math.min(1, t), centerPt);
    const scale = 1.28 - t * 0.54;
    v.fromBufferAttribute(posAttr, i).sub(centerPt).multiplyScalar(scale).add(centerPt);
    posAttr.setXYZ(i, v.x, v.y, v.z);
  }
  trunkGeo.computeVertexNormals();

  const trunk = new THREE.Mesh(trunkGeo, trunkMat);
  trunk.castShadow = true;
  trunk.receiveShadow = true;
  group.add(trunk);

  // Swaying crown pivot at trunk top
  const swayPivot = new THREE.Group();
  swayPivot.position.set(leanX, height - 0.1, leanZ);
  group.add(swayPivot);

  // Fibrous crown shaft bulb
  const bulb = new THREE.Mesh(bulbGeo, bulbMat);
  bulb.scale.set(1.0, 1.2, 1.0);
  swayPivot.add(bulb);

  // Subtle hanging amber-brown date clusters
  for (let i = 0; i < 3; i++) {
    const a = (i / 3) * Math.PI * 2 + 0.4;
    const dates = new THREE.Mesh(dateGeo, dateMat);
    dates.scale.set(0.85, 1.35, 0.85);
    dates.position.set(Math.cos(a) * 0.34, -0.32, Math.sin(a) * 0.34);
    swayPivot.add(dates);
  }

  // Lower drooping ring (7 fronds) + upper fresher ring (5 fronds)
  for (let i = 0; i < 7; i++) {
    const frond = new THREE.Mesh(frondGeo, i % 2 === 0 ? frondMatB : frondMatA);
    frond.rotation.order = 'YXZ';
    frond.rotation.y = (i / 7) * Math.PI * 2 + phase * 0.3;
    frond.rotation.z = -0.18 - (i % 2) * 0.14;
    frond.scale.setScalar(0.94 + (i % 3) * 0.08);
    frond.castShadow = true;
    swayPivot.add(frond);
  }
  for (let i = 0; i < 5; i++) {
    const frond = new THREE.Mesh(frondGeo, frondMatB);
    frond.rotation.order = 'YXZ';
    frond.rotation.y = (i / 5) * Math.PI * 2 + 0.35;
    frond.rotation.z = 0.36 + (i % 2) * 0.12;
    frond.scale.setScalar(0.76 + (i % 2) * 0.08);
    frond.castShadow = true;
    swayPivot.add(frond);
  }

  // Batch swaying crown parts by material (bulb, dates, frondA, frondB) — do NOT dispose shared geometries!
  batchGroupByMaterial(swayPivot, undefined, { disposeSources: false });

  return { group, swayPivot, phase, amplitude: 0.038 };
}

const acaciaMatCache = new WeakMap<
  object,
  {
    barkMat: THREE.MeshStandardMaterial;
    canopyMat1: THREE.MeshStandardMaterial;
    canopyMat2: THREE.MeshStandardMaterial;
    trunkGeo: THREE.CylinderGeometry;
    rootGeo: THREE.CylinderGeometry;
    crownGeo: THREE.DodecahedronGeometry;
  }
>();

function getAcaciaAssets(
  textures: Pick<ProceduralTexturePack, 'barkAlbedo' | 'barkBump' | 'canopyAlbedo'>
) {
  let cached = acaciaMatCache.get(textures.canopyAlbedo);
  if (!cached) {
    const barkMat = new THREE.MeshStandardMaterial({
      color: 0x8e7459,
      map: textures.barkAlbedo,
      bumpMap: textures.barkBump,
      bumpScale: 0.06,
      roughness: 0.94,
      metalness: 0.02,
    });
    const canopyMat1 = new THREE.MeshStandardMaterial({
      color: 0xcbd1aa,
      map: textures.canopyAlbedo,
      roughness: 0.9,
      metalness: 0.02,
    });
    const canopyMat2 = canopyMat1.clone();
    canopyMat2.color.setHex(0xa8b588);
    cached = {
      barkMat,
      canopyMat1,
      canopyMat2,
      trunkGeo: new THREE.CylinderGeometry(0.18, 0.34, 2.5, 9),
      rootGeo: new THREE.CylinderGeometry(0.08, 0.14, 0.9, 6),
      crownGeo: new THREE.DodecahedronGeometry(1.0, 1),
    };
    acaciaMatCache.set(textures.canopyAlbedo, cached);
  }
  return cached;
}

/**
 * Gnarled arid desert acacia / olive tree with branching limbs and layered leaf canopies.
 */
export function buildAcaciaTree(
  textures: Pick<ProceduralTexturePack, 'barkAlbedo' | 'barkBump' | 'canopyAlbedo'>,
  scale = 1.0,
  phase = 0
): SwayingTreeHandle {
  const group = new THREE.Group();
  group.scale.setScalar(scale);

  const { barkMat, canopyMat1, canopyMat2, trunkGeo, rootGeo, crownGeo } =
    getAcaciaAssets(textures);

  // Main trunk
  const trunk = new THREE.Mesh(trunkGeo, barkMat);
  trunk.position.y = 1.25;
  trunk.rotation.z = 0.08;
  trunk.castShadow = true;
  trunk.receiveShadow = true;
  group.add(trunk);

  // Subtle exposed roots
  for (let r = 0; r < 3; r++) {
    const a = (r / 3) * Math.PI * 2 + phase;
    const root = new THREE.Mesh(rootGeo, barkMat);
    root.position.set(Math.cos(a) * 0.24, 0.18, Math.sin(a) * 0.24);
    root.rotation.set(Math.sin(a) * 0.95, 0, -Math.cos(a) * 0.95);
    group.add(root);
  }

  const swayPivot = new THREE.Group();
  swayPivot.position.set(0.08, 2.15, 0);
  group.add(swayPivot);

  const branchDefs = [
    { x: -1.35, y: 1.55, z: 0.62, r: 1.15, h: 0.28 },
    { x: 1.45, y: 1.78, z: -0.52, r: 1.28, h: 0.30 },
    { x: -0.22, y: 2.08, z: -1.18, r: 1.12, h: 0.26 },
    { x: 0.28, y: 2.25, z: 0.98, r: 1.05, h: 0.25 },
    { x: 0.0, y: 2.48, z: -0.08, r: 1.38, h: 0.30 },
  ];

  // Curved gnarled TubeGeometry primary limbs splitting into natural umbrella foliage tufts
  branchDefs.forEach((b, idx) => {
    if (idx < 4) {
      const curve = new THREE.CatmullRomCurve3([
        new THREE.Vector3(0, -0.05, 0),
        new THREE.Vector3(b.x * 0.34, b.y * 0.56, b.z * 0.34),
        new THREE.Vector3(b.x * 0.88, b.y * 0.94, b.z * 0.88),
      ]);
      const limb = new THREE.Mesh(new THREE.TubeGeometry(curve, 7, 0.085, 6, false), barkMat);
      limb.castShadow = true;
      swayPivot.add(limb);
    }
    // Layered irregular flattened desert acacia foliage tuft triad per limb (never smooth green eggs!)
    const offsets = [
      { ox: 0, oy: 0.14, oz: 0, sr: 1.0, sy: 1.0 },
      { ox: b.r * 0.58, oy: 0.02, oz: -b.r * 0.32, sr: 0.68, sy: 0.78 },
      { ox: -b.r * 0.48, oy: 0.08, oz: b.r * 0.38, sr: 0.62, sy: 0.82 },
    ];
    offsets.forEach((o, j) => {
      const crown = new THREE.Mesh(crownGeo, (idx + j) % 2 === 0 ? canopyMat1 : canopyMat2);
      crown.scale.set(b.r * o.sr * 1.12, b.h * o.sy, b.r * o.sr * 0.92);
      crown.position.set(b.x + o.ox, b.y + o.oy, b.z + o.oz);
      crown.rotation.set((j - 1) * 0.09, idx * 1.15 + j * 0.85 + phase, (j % 2 ? 0.08 : -0.06));
      crown.castShadow = true;
      crown.receiveShadow = true;
      swayPivot.add(crown);
    });
  });

  // Batch static trunk+roots and swaying crown+limbs separately (shared geometries kept alive)
  batchGroupByMaterial(swayPivot, undefined, { disposeSources: false });
  batchGroupByMaterial(group, new Set<THREE.Object3D>([swayPivot]), { disposeSources: false });

  return { group, swayPivot, phase, amplitude: 0.022 };
}

let sharedAgaveAssets: {
  leafMat: THREE.MeshStandardMaterial;
  tipMat: THREE.MeshStandardMaterial;
  outerGeo: THREE.ConeGeometry;
  innerGeo: THREE.ConeGeometry;
} | null = null;

/**
 * Desert agave / succulent plant rosette (multi-blade silhouette grounded at y = 0).
 */
export function buildAgavePlant(scale = 1.0, seed = 0): THREE.Group {
  if (!sharedAgaveAssets) {
    sharedAgaveAssets = {
      leafMat: makeMat(0x526b4c, 0.72, 0.04),
      tipMat: makeMat(0x6d8259, 0.68, 0.04),
      outerGeo: new THREE.ConeGeometry(0.11, 0.72, 5),
      innerGeo: new THREE.ConeGeometry(0.11, 0.52, 5),
    };
  }
  const { leafMat, tipMat, outerGeo, innerGeo } = sharedAgaveAssets;
  const g = new THREE.Group();
  g.scale.setScalar(scale);

  for (let i = 0; i < 11; i++) {
    const outer = i < 6;
    const angle = (i / (outer ? 6 : 5)) * Math.PI * 2 + (outer ? 0 : 0.45) + seed;
    const tilt = outer ? 1.02 : 0.56;
    const len = outer ? 0.72 : 0.52;
    const blade = new THREE.Mesh(outer ? outerGeo : innerGeo, outer ? leafMat : tipMat);
    blade.scale.set(1.0, 1.0, 0.34);
    blade.rotation.order = 'YXZ';
    blade.rotation.y = angle;
    blade.rotation.x = tilt;
    blade.position.set(
      Math.sin(angle) * Math.sin(tilt) * (len * 0.42),
      Math.cos(tilt) * (len * 0.45) + 0.02,
      Math.cos(angle) * Math.sin(tilt) * (len * 0.42)
    );
    blade.castShadow = false;
    g.add(blade);
  }
  // Collapse 11 tiny rosette blades into 2 draw calls (shared geometries kept alive)
  batchGroupByMaterial(g, undefined, { disposeSources: false });
  return g;
}

/**
 * Multi-blade fanned desert grass clump BufferGeometry (grounded at y = 0, used in InstancedMesh).
 */
export function buildGrassClumpGeometry(): THREE.BufferGeometry {
  const positions: number[] = [];
  const normals: number[] = [];
  const bladeCount = 7;
  for (let i = 0; i < bladeCount; i++) {
    const ang = (i / bladeCount) * Math.PI * 2 + (i % 2) * 0.28;
    const h = 0.34 + (i % 3) * 0.14;
    const lean = 0.18 + (i % 2) * 0.14;
    const w = 0.045;
    const ox = Math.cos(ang) * 0.04;
    const oz = Math.sin(ang) * 0.04;
    const px = -Math.sin(ang) * w;
    const pz = Math.cos(ang) * w;
    const tipX = ox + Math.cos(ang) * lean;
    const tipZ = oz + Math.sin(ang) * lean;
    const midX = ox + Math.cos(ang) * (lean * 0.36);
    const midZ = oz + Math.sin(ang) * (lean * 0.36);
    const midY = h * 0.56;

    // Two-segment tapered curving blade (3 triangles)
    const addTri = (
      x1: number, y1: number, z1: number,
      x2: number, y2: number, z2: number,
      x3: number, y3: number, z3: number
    ) => {
      positions.push(x1, y1, z1, x2, y2, z2, x3, y3, z3);
      normals.push(0, 1, 0, 0, 1, 0, 0, 1, 0);
    };

    const mw = 0.58;
    addTri(
      ox - px, 0, oz - pz,
      ox + px, 0, oz + pz,
      midX + px * mw, midY, midZ + pz * mw
    );
    addTri(
      ox - px, 0, oz - pz,
      midX + px * mw, midY, midZ + pz * mw,
      midX - px * mw, midY, midZ - pz * mw
    );
    addTri(
      midX - px * mw, midY, midZ - pz * mw,
      midX + px * mw, midY, midZ + pz * mw,
      tipX, h, tipZ
    );
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute('normal', new THREE.Float32BufferAttribute(normals, 3));
  geo.computeBoundingSphere();
  return geo;
}

/**
 * Overhead military camo-netting shade canopy with poles & stacked supply crates beneath.
 */
export function buildSupplyCanopy(
  camoNetTex: THREE.CanvasTexture,
  woodTex: THREE.CanvasTexture
): THREE.Group {
  const g = new THREE.Group();
  const poleMat = makeSharedPropMat(0x3a3d3f, 0.48, 0.74);
  const netMat = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    map: camoNetTex,
    alphaTest: 0.4,
    side: THREE.DoubleSide,
    roughness: 0.9,
    metalness: 0.02,
  });
  const woodMat = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    map: woodTex,
    roughness: 0.84,
    metalness: 0.04,
  });

  const w = 5.4;
  const d = 4.2;
  const h = 3.25;
  [
    [-w / 2, -d / 2],
    [w / 2, -d / 2],
    [-w / 2, d / 2],
    [w / 2, d / 2],
  ].forEach(([px, pz]) => {
    const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.06, 0.07, h, 8), poleMat);
    pole.position.set(px, h / 2, pz);
    pole.castShadow = true;
    g.add(pole);
  });

  const roofGeo = new THREE.PlaneGeometry(w + 0.9, d + 0.9, 6, 4);
  roofGeo.rotateX(-Math.PI / 2);
  const rp = roofGeo.attributes.position;
  for (let i = 0; i < rp.count; i++) {
    const x = rp.getX(i);
    const z = rp.getZ(i);
    const sag = Math.cos((x / (w * 0.6)) * Math.PI * 0.5) * 0.25 - 0.14 * (Math.abs(z) / (d * 0.5));
    rp.setY(i, sag);
  }
  roofGeo.computeVertexNormals();
  const canopy = new THREE.Mesh(roofGeo, netMat);
  canopy.position.y = h + 0.08;
  canopy.castShadow = true;
  g.add(canopy);

  // Small wooden pallet & olive supply boxes (non-blocking visual prop tucked safely at wall flank)
  const pallet = new THREE.Mesh(new THREE.BoxGeometry(2.2, 0.14, 1.5), woodMat);
  pallet.position.set(-0.6, 0.07, -0.3);
  g.add(pallet);

  const ammoMat = makeSharedPropMat(0x4b533b, 0.68, 0.22);
  const box1 = new THREE.Mesh(new THREE.BoxGeometry(0.85, 0.52, 0.6), ammoMat);
  box1.position.set(-1.05, 0.4, -0.35);
  box1.castShadow = true;
  g.add(box1);

  const box2 = new THREE.Mesh(new THREE.BoxGeometry(0.76, 0.44, 0.56), ammoMat);
  box2.position.set(-0.2, 0.36, -0.18);
  box2.rotation.y = 0.28;
  box2.castShadow = true;
  g.add(box2);

  batchGroupByMaterial(g, undefined, { disposeSources: true });
  return g;
}

let sharedFloodAssets: {
  steelMat: THREE.MeshStandardMaterial;
  plinthMat: THREE.MeshStandardMaterial;
  bulbMat: THREE.MeshStandardMaterial;
  plinthGeo: THREE.BoxGeometry;
  armGeo: THREE.BoxGeometry;
  hoodGeo: THREE.BoxGeometry;
  lensGeo: THREE.PlaneGeometry;
} | null = null;

/**
 * Compound perimeter steel floodlight pole with warm sodium-vapor lamp fixture.
 */
export function buildFloodlightPole(height = 7.4): THREE.Group {
  if (!sharedFloodAssets) {
    sharedFloodAssets = {
      steelMat: makeMat(0x3a3e42, 0.44, 0.78),
      plinthMat: makeMat(0x6c6458, 0.88, 0.04),
      bulbMat: new THREE.MeshStandardMaterial({
        color: 0xffe4ad,
        emissive: 0xffb84d,
        emissiveIntensity: 0.9,
        roughness: 0.25,
        metalness: 0.1,
      }),
      plinthGeo: new THREE.BoxGeometry(0.65, 0.52, 0.65),
      armGeo: new THREE.BoxGeometry(1.15, 0.09, 0.09),
      hoodGeo: new THREE.BoxGeometry(0.62, 0.16, 0.36),
      lensGeo: new THREE.PlaneGeometry(0.5, 0.28),
    };
  }
  const { steelMat, plinthMat, bulbMat, plinthGeo, armGeo, hoodGeo, lensGeo } = sharedFloodAssets;
  const g = new THREE.Group();

  const plinth = new THREE.Mesh(plinthGeo, plinthMat);
  plinth.position.y = 0.26;
  plinth.castShadow = true;
  g.add(plinth);

  const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.065, 0.11, height, 8), steelMat);
  pole.position.y = 0.5 + height / 2;
  pole.castShadow = true;
  g.add(pole);

  const arm = new THREE.Mesh(armGeo, steelMat);
  arm.position.set(0.45, height + 0.38, 0);
  g.add(arm);

  const hood = new THREE.Mesh(hoodGeo, steelMat);
  hood.position.set(0.88, height + 0.28, 0);
  hood.rotation.z = -0.22;
  g.add(hood);

  const lens = new THREE.Mesh(lensGeo, bulbMat);
  lens.rotation.x = Math.PI / 2;
  lens.rotation.y = 0.22;
  lens.position.set(0.86, height + 0.19, 0);
  g.add(lens);

  batchGroupByMaterial(g, undefined, { disposeSources: false });
  return g;
}

let sharedTireAssets: { mat: THREE.MeshStandardMaterial; geo: THREE.TorusGeometry } | null = null;

/**
 * Stacked worn desert vehicle tires prop (grounded at y = 0).
 */
export function buildTireStack(count = 3): THREE.Group {
  if (!sharedTireAssets) {
    const geo = new THREE.TorusGeometry(0.32, 0.14, 10, 18);
    geo.rotateX(Math.PI / 2);
    sharedTireAssets = { mat: makeMat(0x212122, 0.9, 0.06), geo };
  }
  const g = new THREE.Group();
  for (let i = 0; i < count; i++) {
    const t = new THREE.Mesh(sharedTireAssets.geo, sharedTireAssets.mat);
    t.position.set((i % 2) * 0.04, 0.13 + i * 0.24, ((i + 1) % 2) * 0.03);
    t.castShadow = true;
    t.receiveShadow = true;
    g.add(t);
  }
  batchGroupByMaterial(g, undefined, { disposeSources: false });
  return g;
}

let sharedDrumAssets: {
  blueMat: THREE.MeshStandardMaterial;
  oliveMat: THREE.MeshStandardMaterial;
  drumGeo: THREE.CylinderGeometry;
  canGeo: THREE.BoxGeometry;
} | null = null;

/**
 * Blue industrial water drums & olive fuel jerrycan cluster.
 */
export function buildWaterDrumCluster(): THREE.Group {
  if (!sharedDrumAssets) {
    sharedDrumAssets = {
      blueMat: makeMat(0x2b5a88, 0.42, 0.18),
      oliveMat: makeMat(0x4c5439, 0.62, 0.26),
      drumGeo: new THREE.CylinderGeometry(0.3, 0.3, 0.92, 14),
      canGeo: new THREE.BoxGeometry(0.22, 0.44, 0.34),
    };
  }
  const { blueMat, oliveMat, drumGeo, canGeo } = sharedDrumAssets;
  const g = new THREE.Group();

  const d1 = new THREE.Mesh(drumGeo, blueMat);
  d1.position.set(0, 0.46, 0);
  d1.castShadow = true;
  d1.receiveShadow = true;
  g.add(d1);

  const d2 = new THREE.Mesh(drumGeo, blueMat);
  d2.position.set(0.68, 0.46, 0.18);
  d2.castShadow = true;
  d2.receiveShadow = true;
  g.add(d2);

  const can = new THREE.Mesh(canGeo, oliveMat);
  can.position.set(0.34, 0.22, -0.45);
  can.rotation.y = 0.4;
  can.castShadow = true;
  g.add(can);

  batchGroupByMaterial(g, undefined, { disposeSources: false });
  return g;
}

/**
 * Composite desert technical pickup truck (grounded at y = 0).
 */
export function buildTechnicalTruck(): THREE.Group {
  const g = new THREE.Group();
  const bodyMat = makeSharedPropMat(0x9a8665, 0.64, 0.26);
  const darkMat = makeSharedPropMat(0x232528, 0.45, 0.65);
  const tireMat = makeSharedPropMat(0x1b1b1c, 0.9, 0.05);
  const rustMat = makeSharedPropMat(0x634029, 0.85, 0.22);
  // Glossy metallic tinted glass via MeshStandardMaterial (avoids costly Physical clearcoat shader)
  const glassMat = makeSharedPropMat(0x263846, 0.14, 0.85);

  // Lower chassis
  const chassis = new THREE.Mesh(new THREE.BoxGeometry(2.1, 0.56, 5.0), darkMat);
  chassis.position.y = 0.54;
  chassis.castShadow = true;
  chassis.receiveShadow = true;
  g.add(chassis);

  // Bull bar bumper on front
  const bumper = new THREE.Mesh(new THREE.BoxGeometry(2.26, 0.3, 0.22), darkMat);
  bumper.position.set(0, 0.72, -2.56);
  g.add(bumper);

  // Main truck bed side walls + hood
  const bed = new THREE.Mesh(new THREE.BoxGeometry(2.2, 0.62, 2.45), bodyMat);
  bed.position.set(0, 0.92, 1.25);
  bed.castShadow = true;
  bed.receiveShadow = true;
  g.add(bed);

  const hood = new THREE.Mesh(new THREE.BoxGeometry(2.2, 0.58, 1.55), bodyMat);
  hood.position.set(0, 0.9, -1.7);
  hood.castShadow = true;
  hood.receiveShadow = true;
  g.add(hood);

  // Cab + side mirrors
  const cab = new THREE.Mesh(new THREE.BoxGeometry(2.08, 0.88, 1.65), bodyMat);
  cab.position.set(0, 1.58, -0.35);
  cab.castShadow = true;
  cab.receiveShadow = true;
  g.add(cab);

  [-1.18, 1.18].forEach((mx) => {
    const mirror = new THREE.Mesh(new THREE.BoxGeometry(0.18, 0.22, 0.1), darkMat);
    mirror.position.set(mx, 1.58, -0.95);
    g.add(mirror);
  });

  const windshield = new THREE.Mesh(new THREE.BoxGeometry(1.9, 0.54, 0.1), glassMat);
  windshield.position.set(0, 1.62, -1.16);
  windshield.rotation.x = -0.22;
  g.add(windshield);

  // Roll bar + mounted heavy machine gun silhouette in bed
  [-0.86, 0.86].forEach((bx) => {
    const post = new THREE.Mesh(new THREE.CylinderGeometry(0.055, 0.055, 0.86, 8), darkMat);
    post.position.set(bx, 1.58, 0.82);
    g.add(post);
  });
  const cross = new THREE.Mesh(new THREE.CylinderGeometry(0.055, 0.055, 1.82, 8), darkMat);
  cross.rotation.z = Math.PI / 2;
  cross.position.set(0, 2.0, 0.82);
  g.add(cross);

  // Bed turret post + MG barrel
  const turretPost = new THREE.Mesh(new THREE.CylinderGeometry(0.06, 0.08, 0.88, 8), darkMat);
  turretPost.position.set(0, 1.64, 1.4);
  g.add(turretPost);
  const mgBody = new THREE.Mesh(new THREE.BoxGeometry(0.16, 0.18, 0.58), darkMat);
  mgBody.position.set(0, 2.1, 1.25);
  g.add(mgBody);
  const mgBarrel = new THREE.Mesh(new THREE.CylinderGeometry(0.025, 0.032, 0.72, 8), rustMat);
  mgBarrel.rotation.x = Math.PI / 2;
  mgBarrel.position.set(0, 2.12, 0.65);
  g.add(mgBarrel);

  // Spare tire strapped on rear tailgate
  const spare = new THREE.Mesh(new THREE.CylinderGeometry(0.38, 0.38, 0.24, 14), tireMat);
  spare.rotation.x = Math.PI / 2;
  spare.position.set(0, 0.96, 2.56);
  g.add(spare);

  // Wheels
  const wheelGeo = new THREE.CylinderGeometry(0.45, 0.45, 0.32, 16);
  wheelGeo.rotateZ(Math.PI / 2);
  const rimGeo = new THREE.CylinderGeometry(0.22, 0.22, 0.34, 12);
  rimGeo.rotateZ(Math.PI / 2);
  const rimMat = makeSharedPropMat(0x555659, 0.35, 0.8);
  const wheelPositions = [
    [-1.08, 0.45, -1.55],
    [1.08, 0.45, -1.55],
    [-1.08, 0.45, 1.5],
    [1.08, 0.45, 1.5],
  ];
  for (const [wx, wy, wz] of wheelPositions) {
    const w = new THREE.Mesh(wheelGeo, tireMat);
    w.position.set(wx, wy, wz);
    w.castShadow = true;
    g.add(w);
    const rim = new THREE.Mesh(rimGeo, rimMat);
    rim.position.set(wx, wy, wz);
    g.add(rim);
  }

  // Headlights
  const hlMat = makeSharedPropMat(0xfff0c8, 0.2, 0.4);
  [-0.78, 0.78].forEach((hx) => {
    const hl = new THREE.Mesh(new THREE.BoxGeometry(0.32, 0.16, 0.08), hlMat);
    hl.position.set(hx, 0.96, -2.5);
    g.add(hl);
  });

  batchGroupByMaterial(g, undefined, { disposeSources: true });
  return g;
}

/**
 * Tall composite guard watchtower landmark with ladder, parapet, cross-bracing & searchlight.
 */
export function buildWatchtower(concreteMat: THREE.Material, sandbagMat: THREE.Material): THREE.Group {
  const g = new THREE.Group();
  const steelMat = makeSharedPropMat(0x3a3d40, 0.46, 0.74);
  const roofMat = makeSharedPropMat(0x5a5247, 0.65, 0.4);
  const lampLensMat = new THREE.MeshStandardMaterial({
    color: 0xffe09c,
    emissive: 0xffc668,
    emissiveIntensity: 0.75,
    roughness: 0.22,
  });

  const base = new THREE.Mesh(new THREE.BoxGeometry(3.4, 1.1, 3.4), concreteMat);
  base.position.y = 0.55;
  base.castShadow = true;
  base.receiveShadow = true;
  g.add(base);

  const legH = 6.2;
  const offsets = [
    [-1.3, -1.3],
    [1.3, -1.3],
    [-1.3, 1.3],
    [1.3, 1.3],
  ];
  for (const [lx, lz] of offsets) {
    const leg = new THREE.Mesh(new THREE.BoxGeometry(0.22, legH, 0.22), steelMat);
    leg.position.set(lx, 1.1 + legH / 2, lz);
    leg.castShadow = true;
    g.add(leg);
  }

  // Horizontal struts + ladder along rear face
  [2.8, 5.1].forEach((y) => {
    const s1 = new THREE.Mesh(new THREE.BoxGeometry(2.8, 0.14, 0.14), steelMat);
    s1.position.set(0, y, -1.3);
    const s2 = s1.clone();
    s2.position.z = 1.3;
    const s3 = new THREE.Mesh(new THREE.BoxGeometry(0.14, 0.14, 2.8), steelMat);
    s3.position.set(-1.3, y, 0);
    const s4 = s3.clone();
    s4.position.x = 1.3;
    g.add(s1, s2, s3, s4);
  });

  // Ladder rails + rungs
  [-0.26, 0.26].forEach((lx) => {
    const rail = new THREE.Mesh(new THREE.BoxGeometry(0.06, 6.4, 0.06), steelMat);
    rail.position.set(lx, 4.2, -1.42);
    g.add(rail);
  });
  for (let ry = 1.4; ry <= 7.0; ry += 0.45) {
    const rung = new THREE.Mesh(new THREE.BoxGeometry(0.56, 0.04, 0.04), steelMat);
    rung.position.set(0, ry, -1.42);
    g.add(rung);
  }

  // Deck platform
  const deck = new THREE.Mesh(new THREE.BoxGeometry(3.6, 0.28, 3.6), steelMat);
  deck.position.y = 7.3;
  deck.castShadow = true;
  deck.receiveShadow = true;
  g.add(deck);

  // Sandbag parapet
  const wallN = new THREE.Mesh(new THREE.BoxGeometry(3.6, 1.05, 0.35), sandbagMat);
  wallN.position.set(0, 7.95, -1.62);
  const wallS = wallN.clone();
  wallS.position.z = 1.62;
  const wallW = new THREE.Mesh(new THREE.BoxGeometry(0.35, 1.05, 3.2), sandbagMat);
  wallW.position.set(-1.62, 7.95, 0);
  const wallE = wallW.clone();
  wallE.position.x = 1.62;
  g.add(wallN, wallS, wallW, wallE);

  for (const [lx, lz] of offsets) {
    const post = new THREE.Mesh(new THREE.BoxGeometry(0.12, 2.4, 0.12), steelMat);
    post.position.set(lx, 8.6, lz);
    g.add(post);
  }
  const roof = new THREE.Mesh(new THREE.BoxGeometry(4.4, 0.18, 4.4), roofMat);
  roof.position.y = 9.85;
  roof.rotation.x = 0.08;
  roof.castShadow = true;
  g.add(roof);

  // Spotlight housing + warm glass lens
  const lamp = new THREE.Mesh(new THREE.CylinderGeometry(0.18, 0.22, 0.32, 10), steelMat);
  lamp.rotation.x = Math.PI / 2.2;
  lamp.position.set(0, 8.6, 1.85);
  g.add(lamp);
  const lens = new THREE.Mesh(new THREE.CircleGeometry(0.16, 10), lampLensMat);
  lens.position.set(0, 8.58, 2.02);
  g.add(lens);

  batchGroupByMaterial(g, undefined, { disposeSources: true });
  return g;
}

/**
 * Composite explosive red fuel drum with rolled ribs and warning stripe.
 */
export function buildExplosiveBarrel(radius: number, height: number): THREE.Group {
  const g = new THREE.Group();
  const redMat = makeSharedPropMat(0xb52f27, 0.45, 0.42);
  const bandMat = makeSharedPropMat(0xe5b950, 0.5, 0.2);
  const darkMat = makeSharedPropMat(0x282625, 0.35, 0.72);

  const body = new THREE.Mesh(new THREE.CylinderGeometry(radius, radius, height, 16), redMat);
  body.position.y = height / 2;
  body.castShadow = true;
  body.receiveShadow = true;
  g.add(body);

  const band = new THREE.Mesh(new THREE.CylinderGeometry(radius + 0.008, radius + 0.008, height * 0.22, 16), bandMat);
  band.position.y = height * 0.54;
  g.add(band);

  [height * 0.18, height * 0.82, height * 0.98].forEach((ry) => {
    const rib = new THREE.Mesh(new THREE.TorusGeometry(radius + 0.01, 0.02, 8, 18), darkMat);
    rib.rotation.x = Math.PI / 2;
    rib.position.y = ry;
    g.add(rib);
  });

  batchGroupByMaterial(g, undefined, { disposeSources: true });
  return g;
}

/**
 * Rooftop communications dish & antenna mast for the central Command Bunker.
 */
export function buildRadioMast(): THREE.Group {
  const g = new THREE.Group();
  const steelMat = makeSharedPropMat(0x4b4e52, 0.42, 0.76);
  const whiteMat = makeSharedPropMat(0xdcd6cb, 0.5, 0.25);

  const base = new THREE.Mesh(new THREE.BoxGeometry(1.4, 0.4, 1.4), steelMat);
  base.position.y = 0.2;
  g.add(base);

  const mast = new THREE.Mesh(new THREE.CylinderGeometry(0.08, 0.22, 7.4, 8), steelMat);
  mast.position.y = 3.9;
  mast.castShadow = true;
  g.add(mast);

  const dish = new THREE.Mesh(new THREE.SphereGeometry(1.05, 16, 12, 0, Math.PI * 2, 0, Math.PI * 0.36), whiteMat);
  dish.rotation.x = Math.PI * 0.62;
  dish.position.set(1.9, 1.5, 0.4);
  dish.castShadow = true;
  g.add(dish);
  const dishPost = new THREE.Mesh(new THREE.CylinderGeometry(0.08, 0.12, 1.5, 8), steelMat);
  dishPost.position.set(1.9, 0.75, 0.4);
  g.add(dishPost);

  [5.2, 6.4].forEach((y, i) => {
    const bar = new THREE.Mesh(new THREE.BoxGeometry(2.2 - i * 0.5, 0.08, 0.08), steelMat);
    bar.position.y = y;
    g.add(bar);
  });

  const beacon = new THREE.Mesh(
    new THREE.SphereGeometry(0.14, 10, 8),
    new THREE.MeshBasicMaterial({ color: 0xe84838 })
  );
  beacon.position.y = 7.65;
  g.add(beacon);

  batchGroupByMaterial(g, undefined, { disposeSources: true });
  return g;
}

export interface PortableShieldHandle {
  group: THREE.Group;
  panelMat: THREE.MeshStandardMaterial;
  rimMat: THREE.MeshStandardMaterial;
}

/**
 * Deployable Free Fire-style portable tactical shield barrier ("gloo wall"):
 * armored composite base, ribbed translucent cyan polymer energy panels,
 * steel crossbars & side clamps, and a crisp glowing upper rim.
 */
export function buildPortableShieldMesh(
  width = 3.2,
  height = 1.62
): PortableShieldHandle {
  const group = new THREE.Group();

  const baseMat = makeSharedPropMat(0x212932, 0.45, 0.72);
  const clampMat = makeSharedPropMat(0x4b5763, 0.36, 0.8);
  const hazardMat = makeSharedPropMat(0xd4a44a, 0.48, 0.25);

  const panelMat = new THREE.MeshStandardMaterial({
    color: 0x3ec8e8,
    emissive: 0x168cb0,
    emissiveIntensity: 0.72,
    roughness: 0.16,
    metalness: 0.12,
    transparent: true,
    opacity: 0.74,
    side: THREE.DoubleSide,
  });

  const rimMat = new THREE.MeshStandardMaterial({
    color: 0xbbf4ff,
    emissive: 0x4de0ff,
    emissiveIntensity: 1.35,
    roughness: 0.15,
    metalness: 0.2,
  });

  // Heavy ground anchor base plate + angled front/rear stabilizers
  const base = new THREE.Mesh(new THREE.BoxGeometry(width + 0.08, 0.24, 0.56), baseMat);
  base.position.y = 0.12;
  base.castShadow = true;
  base.receiveShadow = true;
  group.add(base);

  const hazardTrim = new THREE.Mesh(new THREE.BoxGeometry(width * 0.84, 0.06, 0.58), hazardMat);
  hazardTrim.position.y = 0.1;
  group.add(hazardTrim);

  // 3 gently curved/angled ballistic gloo-wall panels (center + flared wings)
  const centerW = width * 0.46;
  const wingW = width * 0.29;
  const panelH = height - 0.28;
  const panelY = 0.24 + panelH / 2;

  const centerPanel = new THREE.Mesh(new THREE.BoxGeometry(centerW, panelH, 0.12), panelMat);
  centerPanel.position.set(0, panelY, 0.06);
  centerPanel.castShadow = true;
  centerPanel.receiveShadow = true;
  group.add(centerPanel);

  // Horizontal composite ribs across center panel for crisp sci-fi tactical texture
  [0.52, 0.96, 1.34].forEach((ry) => {
    const rib = new THREE.Mesh(new THREE.BoxGeometry(centerW + 0.02, 0.06, 0.16), clampMat);
    rib.position.set(0, ry, 0.06);
    group.add(rib);
  });

  // Subtle top emissive energy edge along center
  const centerRim = new THREE.Mesh(new THREE.BoxGeometry(centerW + 0.04, 0.075, 0.17), rimMat);
  centerRim.position.set(0, height - 0.02, 0.06);
  group.add(centerRim);

  // Left & Right slightly angled protective wings
  [-1, 1].forEach((side) => {
    const wing = new THREE.Group();
    wing.position.set(side * (centerW / 2), 0, 0.06);
    wing.rotation.y = side * -0.2;

    const wPanel = new THREE.Mesh(new THREE.BoxGeometry(wingW, panelH - 0.04, 0.11), panelMat);
    wPanel.position.set(side * (wingW / 2), panelY - 0.02, 0);
    wPanel.castShadow = true;
    wPanel.receiveShadow = true;
    wing.add(wPanel);

    [0.52, 0.96].forEach((ry) => {
      const wRib = new THREE.Mesh(new THREE.BoxGeometry(wingW, 0.055, 0.145), clampMat);
      wRib.position.set(side * (wingW / 2), ry, 0);
      wing.add(wRib);
    });

    const wRim = new THREE.Mesh(new THREE.BoxGeometry(wingW, 0.07, 0.15), rimMat);
    wRim.position.set(side * (wingW / 2), height - 0.06, 0);
    wing.add(wRim);

    const outerPost = new THREE.Mesh(new THREE.BoxGeometry(0.11, height - 0.14, 0.2), baseMat);
    outerPost.position.set(side * wingW, (height - 0.14) / 2 + 0.08, 0);
    outerPost.castShadow = true;
    wing.add(outerPost);

    group.add(wing);

    // Hinge clamp posts between center & wing
    const hinge = new THREE.Mesh(new THREE.BoxGeometry(0.12, height - 0.08, 0.22), clampMat);
    hinge.position.set(side * (centerW / 2), (height - 0.08) / 2 + 0.06, 0.06);
    hinge.castShadow = true;
    group.add(hinge);
  });

  // Glowing core emitter strip centered on base
  const emitter = new THREE.Mesh(new THREE.BoxGeometry(0.68, 0.08, 0.6), rimMat);
  emitter.position.set(0, 0.25, 0);
  group.add(emitter);

  // Batch panels, rims, posts, clamps & hazard trim while keeping panelMat/rimMat distinct for damage feedback
  batchGroupByMaterial(group, undefined, { disposeSources: true });
  return { group, panelMat, rimMat };
}

export interface DroppedRifleHandle {
  group: THREE.Group;
  riflePivot: THREE.Group;
  ring: THREE.Mesh;
}

let sharedPickupAssets: {
  metalMat: THREE.MeshStandardMaterial;
  woodMat: THREE.MeshStandardMaterial;
  magMat: THREE.MeshStandardMaterial;
  accentMat: THREE.MeshStandardMaterial;
  ringMat: THREE.MeshBasicMaterial;
  ringGeo: THREE.RingGeometry;
} | null = null;

/**
 * Dropped enemy rifle pickup (one-shot throwable weapon) with high-visibility
 * pulsing golden-amber ground halo so it's unmistakable mid-combat.
 */
export function buildDroppedRifleModel(): DroppedRifleHandle {
  if (!sharedPickupAssets) {
    sharedPickupAssets = {
      metalMat: makeMat(0x23262a, 0.3, 0.85),
      woodMat: makeMat(0x7c4e2a, 0.62, 0.14),
      magMat: makeMat(0x181a1c, 0.42, 0.65),
      accentMat: new THREE.MeshStandardMaterial({
        color: 0xffd26a,
        emissive: 0xff9e2c,
        emissiveIntensity: 0.9,
        roughness: 0.25,
        metalness: 0.4,
      }),
      ringMat: new THREE.MeshBasicMaterial({
        color: 0xffbe42,
        transparent: true,
        opacity: 0.82,
        side: THREE.DoubleSide,
        depthWrite: false,
      }),
      ringGeo: new THREE.RingGeometry(0.46, 0.62, 24),
    };
  }
  const { metalMat, woodMat, magMat, accentMat, ringMat, ringGeo } = sharedPickupAssets;

  const group = new THREE.Group();

  // Pulsing ground pickup halo
  const ring = new THREE.Mesh(ringGeo, ringMat.clone());
  ring.rotation.x = -Math.PI / 2;
  ring.position.y = 0.06;
  group.add(ring);

  // Floating angled rifle pivot
  const riflePivot = new THREE.Group();
  riflePivot.position.y = 0.46;
  riflePivot.rotation.z = 0.14;
  group.add(riflePivot);

  const stock = new THREE.Mesh(new THREE.BoxGeometry(0.06, 0.11, 0.26), woodMat);
  stock.position.set(0, -0.02, 0.28);
  riflePivot.add(stock);

  const receiver = new THREE.Mesh(new THREE.BoxGeometry(0.072, 0.12, 0.38), metalMat);
  receiver.position.set(0, 0.015, 0);
  riflePivot.add(receiver);

  const grip = new THREE.Mesh(new THREE.BoxGeometry(0.048, 0.13, 0.06), woodMat);
  grip.position.set(0, -0.1, 0.09);
  grip.rotation.x = 0.32;
  riflePivot.add(grip);

  const mag = new THREE.Mesh(new THREE.BoxGeometry(0.048, 0.2, 0.088), magMat);
  mag.position.set(0, -0.12, -0.1);
  mag.rotation.x = -0.26;
  riflePivot.add(mag);

  const handguard = new THREE.Mesh(new THREE.BoxGeometry(0.064, 0.09, 0.3), woodMat);
  handguard.position.set(0, 0.01, -0.28);
  riflePivot.add(handguard);

  const barrel = new THREE.Mesh(new THREE.CylinderGeometry(0.018, 0.022, 0.38, 8), metalMat);
  barrel.rotation.x = Math.PI / 2;
  barrel.position.set(0, 0.025, -0.52);
  riflePivot.add(barrel);

  // Bright amber strap/band accent for crisp pickup readability
  const band = new THREE.Mesh(new THREE.BoxGeometry(0.084, 0.055, 0.07), accentMat);
  band.position.set(0, 0.04, -0.16);
  riflePivot.add(band);

  batchGroupByMaterial(riflePivot, undefined, { disposeSources: true });

  return { group, riflePivot, ring };
}

export interface DesertJeepHandle {
  root: THREE.Group;
  bodyPivot: THREE.Group;
  wheels: THREE.Object3D[];
  frontSteerPivots: THREE.Object3D[];
  rightDoorPivot: THREE.Group;
  brakeGlowMat: THREE.MeshStandardMaterial;
  strobeMat: THREE.MeshStandardMaterial;
  beamGroup: THREE.Group;
}

/**
 * Builds a rugged desert tactical 4x4 insertion jeep facing local -Z.
 * Supports chassis body roll/pitch, steerable front wheels, spinning tires,
 * and an articulated passenger door for the operator drop-out sequence.
 */
export function buildDesertJeepModel(contactShadowTex: THREE.CanvasTexture): DesertJeepHandle {
  const root = new THREE.Group();

  // Ground contact shadow hugging terrain under the chassis
  const shadow = new THREE.Mesh(
    new THREE.PlaneGeometry(2.85, 5.1),
    new THREE.MeshBasicMaterial({
      map: contactShadowTex,
      transparent: true,
      opacity: 0.72,
      depthWrite: false,
    })
  );
  shadow.rotation.x = -Math.PI / 2;
  shadow.position.y = 0.04;
  root.add(shadow);

  // Chassis body pivot (tilts outward on drift & squats on brake/accel)
  const bodyPivot = new THREE.Group();
  bodyPivot.position.y = 0.56;
  root.add(bodyPivot);

  const desertTan = makeMat(0x9e7d4b, 0.62, 0.18);
  const darkTan = makeMat(0x755b35, 0.68, 0.14);
  const steelMat = makeMat(0x202327, 0.42, 0.68);
  const trimMat = makeMat(0x36332d, 0.66, 0.28);
  const rubberMat = makeMat(0x18191b, 0.9, 0.04);
  const rimMat = makeMat(0x3e3930, 0.36, 0.72);
  const glassMat = new THREE.MeshStandardMaterial({
    color: 0x1e2c34,
    roughness: 0.16,
    metalness: 0.82,
    transparent: true,
    opacity: 0.72,
  });
  const headlightMat = new THREE.MeshStandardMaterial({
    color: 0xfff0c8,
    emissive: 0xffd27a,
    emissiveIntensity: 1.5,
    roughness: 0.18,
  });
  const brakeGlowMat = new THREE.MeshStandardMaterial({
    color: 0x7a1a16,
    emissive: 0xff2b1f,
    emissiveIntensity: 0.35,
    roughness: 0.28,
  });
  const strobeMat = new THREE.MeshStandardMaterial({
    color: 0xffb347,
    emissive: 0xff9b1f,
    emissiveIntensity: 2.2,
    roughness: 0.22,
  });
  const shackleMat = makeMat(0x9b2e24, 0.48, 0.45);
  const tarpMat = makeMat(0x5e5a44, 0.92, 0.02);
  const jerryCanMat = makeMat(0x7c3324, 0.62, 0.22);

  const addBox = (
    parent: THREE.Object3D,
    w: number,
    h: number,
    d: number,
    x: number,
    y: number,
    z: number,
    mat: THREE.Material,
    cast = true
  ) => {
    const m = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), mat);
    m.position.set(x, y, z);
    m.castShadow = cast;
    m.receiveShadow = true;
    parent.add(m);
    return m;
  };

  // Heavy lower chassis rails & skid plate
  addBox(bodyPivot, 1.68, 0.26, 4.15, 0, 0.0, 0, steelMat);
  addBox(bodyPivot, 1.88, 0.36, 1.25, 0, 0.28, -1.45, desertTan); // Front hood / engine bay
  addBox(bodyPivot, 1.62, 0.09, 0.78, 0, 0.48, -1.35, darkTan); // Raised hood vent bulge
  addBox(bodyPivot, 1.94, 0.18, 0.34, 0, 0.06, -2.18, steelMat); // Front bullbar bumper
  addBox(bodyPivot, 1.26, 0.42, 0.1, 0, 0.34, -2.24, steelMat); // Push bar loop
  addBox(bodyPivot, 1.94, 0.18, 0.28, 0, 0.06, 2.14, steelMat); // Rear bumper

  // Grille slats
  addBox(bodyPivot, 1.38, 0.3, 0.06, 0, 0.3, -2.07, steelMat, false);

  // Dual glowing headlights & tail/brake lights
  addBox(bodyPivot, 0.28, 0.14, 0.06, -0.68, 0.3, -2.09, headlightMat, false);
  addBox(bodyPivot, 0.28, 0.14, 0.06, 0.68, 0.3, -2.09, headlightMat, false);
  addBox(bodyPivot, 0.24, 0.14, 0.06, -0.74, 0.32, 2.08, brakeGlowMat, false);
  addBox(bodyPivot, 0.24, 0.14, 0.06, 0.74, 0.32, 2.08, brakeGlowMat, false);
  // Front winch drum & red recovery tow shackles on bullbar
  const winch = new THREE.Mesh(new THREE.CylinderGeometry(0.11, 0.11, 0.46, 10), steelMat);
  winch.rotation.z = Math.PI / 2;
  winch.position.set(0, 0.18, -2.26);
  bodyPivot.add(winch);
  addBox(bodyPivot, 0.1, 0.1, 0.12, -0.58, 0.08, -2.35, shackleMat, false);
  addBox(bodyPivot, 0.1, 0.1, 0.12, 0.58, 0.08, -2.35, shackleMat, false);

  // Soft radial daylight-safe LED lens glow halos (no hard cone whiteout edges)
  const beamGroup = new THREE.Group();
  const glowCanvas = document.createElement('canvas');
  glowCanvas.width = 64;
  glowCanvas.height = 64;
  const gCtx = glowCanvas.getContext('2d');
  if (gCtx) {
    const grad = gCtx.createRadialGradient(32, 32, 0, 32, 32, 32);
    grad.addColorStop(0, 'rgba(255, 246, 214, 0.95)');
    grad.addColorStop(0.28, 'rgba(255, 212, 132, 0.42)');
    grad.addColorStop(0.65, 'rgba(255, 190, 96, 0.10)');
    grad.addColorStop(1, 'rgba(255, 180, 80, 0)');
    gCtx.fillStyle = grad;
    gCtx.fillRect(0, 0, 64, 64);
  }
  const lensGlowTex = new THREE.CanvasTexture(glowCanvas);
  const lensHaloMat = new THREE.SpriteMaterial({
    map: lensGlowTex,
    transparent: true,
    opacity: 0.72,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
  });
  for (const bx of [-0.68, 0.68]) {
    const halo = new THREE.Sprite(lensHaloMat);
    halo.position.set(bx, 0.3, -2.14);
    halo.scale.set(0.95, 0.65, 1);
    beamGroup.add(halo);
  }
  const roofHaloMat = lensHaloMat.clone();
  roofHaloMat.opacity = 0.5;
  for (const lx of [-0.44, -0.16, 0.16, 0.44]) {
    const podHalo = new THREE.Sprite(roofHaloMat);
    podHalo.position.set(lx, 1.35, -0.66);
    podHalo.scale.set(0.46, 0.38, 1);
    beamGroup.add(podHalo);
  }
  bodyPivot.add(beamGroup);

  // Flared fenders
  addBox(bodyPivot, 0.22, 0.2, 0.96, -0.98, 0.26, -1.32, darkTan);
  addBox(bodyPivot, 0.22, 0.2, 0.96, 0.98, 0.26, -1.32, darkTan);
  addBox(bodyPivot, 0.22, 0.2, 0.96, -0.98, 0.26, 1.3, darkTan);
  addBox(bodyPivot, 0.22, 0.2, 0.96, 0.98, 0.26, 1.3, darkTan);

  // Side step rails
  addBox(bodyPivot, 0.16, 0.07, 1.65, -0.96, -0.08, -0.02, steelMat);
  addBox(bodyPivot, 0.16, 0.07, 1.65, 0.96, -0.08, -0.02, steelMat);

  // Interior floor tub, seats, dashboard & steering wheel
  addBox(bodyPivot, 1.78, 0.12, 2.65, 0, 0.14, 0.45, trimMat);
  addBox(bodyPivot, 1.72, 0.34, 0.42, 0, 0.42, -0.68, steelMat); // Dashboard
  addBox(bodyPivot, 0.56, 0.18, 0.52, -0.45, 0.29, -0.02, trimMat); // Driver seat cushion
  addBox(bodyPivot, 0.54, 0.58, 0.14, -0.45, 0.62, 0.22, trimMat); // Driver backrest
  addBox(bodyPivot, 0.56, 0.18, 0.52, 0.45, 0.29, -0.02, trimMat); // Passenger seat cushion
  addBox(bodyPivot, 0.54, 0.58, 0.14, 0.45, 0.62, 0.22, trimMat); // Passenger backrest
  addBox(bodyPivot, 1.62, 0.2, 0.56, 0, 0.32, 1.15, trimMat); // Rear jump bench

  // Left body wall & rear bed walls with tactical beltline armor trim
  addBox(bodyPivot, 0.12, 0.48, 2.75, -0.88, 0.38, 0.62, desertTan);
  addBox(bodyPivot, 0.14, 0.09, 2.72, -0.89, 0.5, 0.62, darkTan, false);
  addBox(bodyPivot, 0.14, 0.06, 2.72, -0.89, 0.22, 0.62, steelMat, false);
  addBox(bodyPivot, 0.12, 0.48, 1.38, 0.88, 0.38, 1.3, desertTan); // Right rear wall
  addBox(bodyPivot, 0.14, 0.09, 1.36, 0.89, 0.5, 1.3, darkTan, false);
  addBox(bodyPivot, 0.14, 0.06, 1.36, 0.89, 0.22, 1.3, steelMat, false);
  addBox(bodyPivot, 1.88, 0.5, 0.12, 0, 0.38, 1.98, desertTan); // Tailgate
  addBox(bodyPivot, 1.82, 0.08, 0.14, 0, 0.52, 1.99, darkTan, false);

  // Hinged RIGHT passenger door (swings outward when operator hops out!)
  const rightDoorPivot = new THREE.Group();
  rightDoorPivot.position.set(0.88, 0.38, -0.76);
  addBox(rightDoorPivot, 0.11, 0.48, 1.32, 0, 0, 0.66, desertTan);
  addBox(rightDoorPivot, 0.13, 0.09, 1.3, 0.005, 0.12, 0.66, darkTan, false); // Beltline crease
  addBox(rightDoorPivot, 0.13, 0.06, 1.3, 0.005, -0.16, 0.66, steelMat, false); // Lower rocker armor
  addBox(rightDoorPivot, 0.14, 0.08, 0.18, 0.03, 0.14, 1.1, steelMat, false); // Door handle
  addBox(rightDoorPivot, 0.22, 0.12, 0.08, 0.13, 0.34, 0.12, steelMat, false); // Right wing mirror
  bodyPivot.add(rightDoorPivot);
  addBox(bodyPivot, 0.22, 0.12, 0.08, -1.01, 0.72, -0.64, steelMat, false); // Left wing mirror

  // Sloped windshield frame & tinted glass
  const windshield = new THREE.Group();
  windshield.position.set(0, 0.88, -0.68);
  windshield.rotation.x = 0.26;
  addBox(windshield, 1.76, 0.62, 0.05, 0, 0, 0, glassMat, false);
  addBox(windshield, 1.86, 0.1, 0.09, 0, 0.33, 0, steelMat);
  addBox(windshield, 1.86, 0.09, 0.09, 0, -0.32, 0, steelMat);
  addBox(windshield, 0.09, 0.72, 0.09, -0.88, 0, 0, steelMat);
  addBox(windshield, 0.09, 0.72, 0.09, 0.88, 0, 0, steelMat);
  bodyPivot.add(windshield);

  // Tactical roll cage & canvas roof rack
  addBox(bodyPivot, 0.08, 0.72, 0.08, -0.82, 0.9, 0.42, steelMat);
  addBox(bodyPivot, 0.08, 0.72, 0.08, 0.82, 0.9, 0.42, steelMat);
  addBox(bodyPivot, 0.08, 0.72, 0.08, -0.82, 0.9, 1.85, steelMat);
  addBox(bodyPivot, 0.08, 0.72, 0.08, 0.82, 0.9, 1.85, steelMat);
  addBox(bodyPivot, 0.08, 0.08, 2.58, -0.82, 1.24, 0.62, steelMat);
  addBox(bodyPivot, 0.08, 0.08, 2.58, 0.82, 1.24, 0.62, steelMat);
  addBox(bodyPivot, 1.72, 0.08, 0.08, 0, 1.24, -0.58, steelMat);
  addBox(bodyPivot, 1.72, 0.08, 0.08, 0, 1.24, 0.42, steelMat);
  addBox(bodyPivot, 1.72, 0.08, 0.08, 0, 1.24, 1.85, steelMat);
  addBox(bodyPivot, 1.66, 0.09, 2.18, 0, 1.29, 0.68, tarpMat); // Canvas sunshade roof

  // Interior steering wheel
  const steeringWheel = new THREE.Mesh(new THREE.TorusGeometry(0.16, 0.024, 6, 12), steelMat);
  steeringWheel.position.set(-0.45, 0.66, -0.44);
  steeringWheel.rotation.x = -0.35;
  bodyPivot.add(steeringWheel);

  // Roof-mounted tactical LED lightbar (4 bright fog pods)
  addBox(bodyPivot, 1.22, 0.09, 0.11, 0, 1.35, -0.56, steelMat);
  [-0.44, -0.16, 0.16, 0.44].forEach((lx) => {
    addBox(bodyPivot, 0.18, 0.075, 0.05, lx, 1.35, -0.62, headlightMat, false);
  });

  // Pulsing amber tactical strobe beacons on rear roll bar
  addBox(bodyPivot, 0.14, 0.09, 0.14, -0.76, 1.34, 1.82, strobeMat, false);
  addBox(bodyPivot, 0.14, 0.09, 0.14, 0.76, 1.34, 1.82, strobeMat, false);

  // Iconic military limb-riser brush-guard cables from bullbar to upper roof frame
  [-0.84, 0.84].forEach((cx) => {
    const start = new THREE.Vector3(cx * 0.96, 0.42, -2.02);
    const end = new THREE.Vector3(cx, 1.24, -0.58);
    const dir = new THREE.Vector3().subVectors(end, start);
    const len = dir.length();
    const cable = new THREE.Mesh(new THREE.CylinderGeometry(0.011, 0.011, len, 5), steelMat);
    cable.position.copy(start).addScaledVector(dir, 0.5);
    cable.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), dir.normalize());
    bodyPivot.add(cable);
  });

  // Dual rear steel exhaust pipes
  [-0.58, 0.58].forEach((ex) => {
    const pipe = new THREE.Mesh(new THREE.CylinderGeometry(0.045, 0.052, 0.34, 8), rimMat);
    pipe.rotation.x = Math.PI / 2 - 0.15;
    pipe.position.set(ex, 0.02, 2.24);
    bodyPivot.add(pipe);
  });

  // Whip radio antenna on rear left corner
  const antenna = new THREE.Mesh(new THREE.CylinderGeometry(0.012, 0.018, 1.65, 6), steelMat);
  antenna.position.set(-0.82, 1.48, 1.88);
  bodyPivot.add(antenna);

  // Rear cargo jerry cans & strapped gear pack
  addBox(bodyPivot, 0.24, 0.42, 0.38, -0.55, 0.56, 1.62, jerryCanMat);
  addBox(bodyPivot, 0.46, 0.32, 0.56, 0.42, 0.52, 1.56, tarpMat);

  // Spare tire mounted on tailgate
  const spare = new THREE.Mesh(new THREE.CylinderGeometry(0.42, 0.42, 0.26, 16), rubberMat);
  spare.rotation.x = Math.PI / 2;
  spare.position.set(0, 0.48, 2.16);
  spare.castShadow = true;
  bodyPivot.add(spare);
  const spareRim = new THREE.Mesh(new THREE.CylinderGeometry(0.2, 0.2, 0.28, 10), rimMat);
  spareRim.rotation.x = Math.PI / 2;
  spareRim.position.set(0, 0.48, 2.16);
  bodyPivot.add(spareRim);

  // 4 thick off-road wheels (front two sit inside steering pivots)
  const tireGeo = new THREE.CylinderGeometry(0.46, 0.46, 0.34, 16);
  tireGeo.rotateZ(Math.PI / 2);
  const rimGeo = new THREE.CylinderGeometry(0.24, 0.24, 0.36, 8);
  rimGeo.rotateZ(Math.PI / 2);

  const wheels: THREE.Object3D[] = [];
  const frontSteerPivots: THREE.Object3D[] = [];
  const wheelCoords: Array<{ x: number; z: number; front: boolean }> = [
    { x: -1.04, z: -1.32, front: true },
    { x: 1.04, z: -1.32, front: true },
    { x: -1.04, z: 1.3, front: false },
    { x: 1.04, z: 1.3, front: false },
  ];

  for (const wc of wheelCoords) {
    const steerPivot = new THREE.Group();
    steerPivot.position.set(wc.x, 0.46, wc.z);
    root.add(steerPivot);

    const wheelSpin = new THREE.Group();
    const tire = new THREE.Mesh(tireGeo, rubberMat);
    tire.castShadow = true;
    tire.receiveShadow = true;
    wheelSpin.add(tire);
    const rim = new THREE.Mesh(rimGeo, rimMat);
    wheelSpin.add(rim);
    // Cross-spoke beadlock bars + axle hub cap for crisp close-up realism
    const spokeA = new THREE.Mesh(new THREE.BoxGeometry(0.38, 0.055, 0.42), steelMat);
    const spokeB = new THREE.Mesh(new THREE.BoxGeometry(0.38, 0.42, 0.055), steelMat);
    const hubCap = new THREE.Mesh(new THREE.CylinderGeometry(0.085, 0.085, 0.41, 8), rimMat);
    hubCap.rotation.z = Math.PI / 2;
    wheelSpin.add(spokeA, spokeB, hubCap);

    steerPivot.add(wheelSpin);
    wheels.push(wheelSpin);
    if (wc.front) {
      frontSteerPivots.push(steerPivot);
    }
  }

  return { root, bodyPivot, wheels, frontSteerPivots, rightDoorPivot, brakeGlowMat, strobeMat, beamGroup };
}

export interface ExtractionHelicopterHandle {
  root: THREE.Group;
  bodyTiltPivot: THREE.Group;
  mainRotor: THREE.Group;
  mainRotorBlurMat: THREE.MeshBasicMaterial;
  tailRotor: THREE.Group;
  ropePivot: THREE.Group;
  ropeSegments: THREE.Group[];
  ropeGrabAnchor: THREE.Object3D;
  searchlightGroup: THREE.Group;
  navRedMat: THREE.MeshStandardMaterial;
  navGreenMat: THREE.MeshStandardMaterial;
  beaconMat: THREE.MeshStandardMaterial;
  downdraftRing: THREE.Mesh;
  downdraftMat: THREE.MeshBasicMaterial;
}

/**
 * Builds a high-detail tactical utility extraction helicopter (MH-60 silhouette, facing local -Z).
 * Includes articulated tilt pivot, open side troop bay with warm amber interior glow,
 * 4-blade main rotor + motion-blur disc, tail rotor, strobing nav beacons, searchlight halos & cones,
 * multi-segment flexible fast-rope with steel carabiner D-ring anchor, and ground downwash dust ring.
 */
export function buildExtractionHelicopterModel(
  contactShadowTex: THREE.CanvasTexture
): ExtractionHelicopterHandle {
  const root = new THREE.Group();

  // Ground rotor downwash ring (positioned independently at y = 0.08 in engine.ts)
  const ringCanvas = document.createElement('canvas');
  ringCanvas.width = 256;
  ringCanvas.height = 256;
  const rCtx = ringCanvas.getContext('2d');
  if (rCtx) {
    const g = rCtx.createRadialGradient(128, 128, 22, 128, 128, 126);
    g.addColorStop(0.0, 'rgba(220, 184, 128, 0.0)');
    g.addColorStop(0.36, 'rgba(226, 192, 134, 0.22)');
    g.addColorStop(0.58, 'rgba(218, 178, 118, 0.56)');
    g.addColorStop(0.78, 'rgba(198, 158, 98, 0.28)');
    g.addColorStop(1.0, 'rgba(180, 140, 82, 0.0)');
    rCtx.fillStyle = g;
    rCtx.fillRect(0, 0, 256, 256);
  }
  const ringTex = new THREE.CanvasTexture(ringCanvas);
  ringTex.colorSpace = THREE.SRGBColorSpace;
  const downdraftMat = new THREE.MeshBasicMaterial({
    map: ringTex,
    transparent: true,
    opacity: 0,
    depthWrite: false,
    side: THREE.DoubleSide,
  });
  const downdraftRing = new THREE.Mesh(new THREE.PlaneGeometry(14, 14), downdraftMat);
  downdraftRing.rotation.x = -Math.PI / 2;
  downdraftRing.position.y = 0.09;

  // Airframe tilt pivot (rolls & pitches independently during bank, flare, and rocket ascent)
  const bodyTiltPivot = new THREE.Group();
  root.add(bodyTiltPivot);

  const hullTex = createAircraftHullTextures();
  const ropeTex = createBraidedRopeTexture();

  const hullMat = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    map: hullTex.albedo,
    normalMap: hullTex.normal,
    normalScale: new THREE.Vector2(1.25, 1.25),
    roughnessMap: hullTex.roughness,
    roughness: 1.0,
    metalness: 0.48,
  });
  const trimMat = new THREE.MeshStandardMaterial({
    color: 0xc2c8b8,
    map: hullTex.albedo,
    normalMap: hullTex.normal,
    normalScale: new THREE.Vector2(1.05, 1.05),
    roughnessMap: hullTex.roughness,
    roughness: 1.0,
    metalness: 0.38,
  });
  const darkMetal = makeMat(0x23272c, 0.3, 0.8);       // Gunmetal struts, turbines, hubs & minigun
  const bladeMat = makeMat(0x1f2326, 0.36, 0.58);
  const tipStripeMat = makeMat(0xe5ba52, 0.38, 0.28);  // High-vis brass-gold rotor tips & livery
  const canopyMat = new THREE.MeshPhysicalMaterial({
    color: 0x10202b,
    roughness: 0.08,
    metalness: 0.9,
    clearcoat: 1.0,
    clearcoatRoughness: 0.08,
    transparent: true,
    opacity: 0.84,
  });
  const cabinGlowMat = new THREE.MeshStandardMaterial({
    color: 0xffd08a,
    emissive: 0xff9b38,
    emissiveIntensity: 2.1,
    roughness: 0.4,
  });
  const headlightMat = new THREE.MeshStandardMaterial({
    color: 0xfff8e6,
    emissive: 0xffe09c,
    emissiveIntensity: 3.1,
    roughness: 0.1,
  });
  const navRedMat = new THREE.MeshStandardMaterial({
    color: 0xff4036,
    emissive: 0xff2218,
    emissiveIntensity: 2.9,
    roughness: 0.2,
  });
  const navGreenMat = new THREE.MeshStandardMaterial({
    color: 0x45ff82,
    emissive: 0x1ee664,
    emissiveIntensity: 2.9,
    roughness: 0.2,
  });
  const beaconMat = new THREE.MeshStandardMaterial({
    color: 0xff5a38,
    emissive: 0xff3b18,
    emissiveIntensity: 3.6,
    roughness: 0.2,
  });
  const ropeMat = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    map: ropeTex.albedo,
    normalMap: ropeTex.normal,
    normalScale: new THREE.Vector2(1.4, 1.4),
    roughness: 0.9,
    metalness: 0.05,
  });
  const carabinerMat = new THREE.MeshStandardMaterial({
    color: 0xe2bc66,
    roughness: 0.22,
    metalness: 0.92,
  }); // Anodized gold forged steel D-ring

  const addBox = (
    parent: THREE.Object3D,
    w: number,
    h: number,
    d: number,
    x: number,
    y: number,
    z: number,
    mat: THREE.Material,
    cast = true
  ) => {
    const m = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), mat);
    m.position.set(x, y, z);
    m.castShadow = cast;
    m.receiveShadow = true;
    parent.add(m);
    return m;
  };

  // --- Primary Sculpted Fuselage Hull & Open Troop Bay ---
  // Beveled armored belly pan & lower fuselage chines
  addBox(bodyTiltPivot, 2.38, 0.28, 5.2, 0, -0.78, 0.15, darkMetal);
  for (const side of [-1, 1]) {
    const chine = new THREE.Mesh(new THREE.BoxGeometry(0.26, 0.34, 4.9), trimMat);
    chine.position.set(side * 1.15, -0.62, 0.05);
    chine.rotation.z = side * 0.42;
    bodyTiltPivot.add(chine);
  }
  // Roof deck replaced by sculpted seamless transmission doghouse fairing (zero boxy stair-steps!)
  const dogScaleUvs = (geo: THREE.BufferGeometry, sx: number, sy: number) => {
    const uv = geo.attributes.uv;
    if (!uv) return;
    for (let i = 0; i < uv.count; i++) {
      uv.setXY(i, uv.getX(i) * sx, uv.getY(i) * sy);
    }
    uv.needsUpdate = true;
  };
  const roofShape = new THREE.Shape();
  roofShape.moveTo(-1.82, 0.62);
  roofShape.lineTo(-1.05, 1.05);
  roofShape.quadraticCurveTo(-0.15, 1.28, 1.25, 1.12);
  roofShape.lineTo(2.42, 0.72);
  roofShape.lineTo(2.15, 0.56);
  roofShape.lineTo(-1.82, 0.56);
  roofShape.closePath();
  const roofGeo = new THREE.ExtrudeGeometry(roofShape, {
    depth: 1.92,
    bevelEnabled: true,
    bevelThickness: 0.14,
    bevelSize: 0.08,
    bevelSegments: 3,
  });
  roofGeo.translate(0, 0, -0.96);
  roofGeo.rotateY(-Math.PI / 2); // Map +X rear -> +Z tail, -X front -> -Z nose
  dogScaleUvs(roofGeo, 0.24, 0.24);
  const sculptedRoof = new THREE.Mesh(roofGeo, hullMat);
  sculptedRoof.castShadow = true;
  sculptedRoof.receiveShadow = true;
  bodyTiltPivot.add(sculptedRoof);

  // Left wall (closed with recessed tactical sliding window & armor frame)
  addBox(bodyTiltPivot, 0.22, 1.38, 3.35, -1.08, 0.02, 0.35, hullMat);
  addBox(bodyTiltPivot, 0.26, 0.48, 1.25, -1.1, 0.18, 0.08, canopyMat, false);
  addBox(bodyTiltPivot, 0.28, 0.06, 1.32, -1.1, 0.44, 0.08, darkMetal, false);
  addBox(bodyTiltPivot, 0.28, 0.06, 1.32, -1.1, -0.08, 0.08, darkMetal, false);
  // Right wall front pillar & rear bulkhead (wide OPEN sliding doorway for rope extraction!)
  addBox(bodyTiltPivot, 0.22, 1.38, 0.65, 1.08, 0.02, -0.95, hullMat);
  addBox(bodyTiltPivot, 0.22, 1.38, 1.4, 1.08, 0.02, 1.3, hullMat);
  // Rear bulkhead enclosing interior bay
  addBox(bodyTiltPivot, 2.18, 1.42, 0.32, 0, 0.02, 2.15, hullMat);
  // Warm amber troop bay interior glow strip & side bench silhouettes
  addBox(bodyTiltPivot, 1.5, 0.08, 1.72, 0, 0.57, 0.25, cabinGlowMat, false);
  addBox(bodyTiltPivot, 1.55, 0.14, 0.58, -0.22, -0.45, 0.9, trimMat, false);
  addBox(bodyTiltPivot, 0.12, 0.72, 0.12, 1.04, 0.25, 0.58, darkMetal, false); // Door rail grab bar
  addBox(bodyTiltPivot, 0.08, 0.08, 1.55, 1.12, 0.62, 0.05, darkMetal, false); // Sliding door track
  // Slightly slid-open cargo door panel tucked behind the doorway
  addBox(bodyTiltPivot, 0.14, 1.24, 1.25, 1.22, 0.02, 1.28, trimMat);

  // M134 Vulcan Door Minigun with Ammo Can & Curved Brass Feed Chute
  const gunMount = new THREE.Group();
  gunMount.position.set(1.06, -0.04, -0.48);
  gunMount.rotation.set(0.08, -0.35, 0);
  const pintle = new THREE.Mesh(new THREE.CylinderGeometry(0.04, 0.04, 0.65, 8), darkMetal);
  pintle.position.set(-0.08, -0.34, 0);
  gunMount.add(pintle);
  const receiver = new THREE.Mesh(new THREE.BoxGeometry(0.24, 0.22, 0.58), darkMetal);
  gunMount.add(receiver);
  const ammoCan = new THREE.Mesh(new THREE.BoxGeometry(0.28, 0.34, 0.38), trimMat);
  ammoCan.position.set(-0.34, -0.24, 0.08);
  gunMount.add(ammoCan);
  const chuteCurve = new THREE.CatmullRomCurve3([
    new THREE.Vector3(-0.3, -0.08, 0.04),
    new THREE.Vector3(-0.18, 0.06, 0.02),
    new THREE.Vector3(-0.08, 0.02, 0.0),
  ]);
  const feedChute = new THREE.Mesh(new THREE.TubeGeometry(chuteCurve, 8, 0.045, 6, false), tipStripeMat);
  gunMount.add(feedChute);
  for (let b = 0; b < 6; b++) {
    const ba = (b * Math.PI) / 3;
    const br = new THREE.Mesh(new THREE.CylinderGeometry(0.014, 0.014, 0.92, 6), darkMetal);
    br.rotation.x = Math.PI / 2;
    br.position.set(Math.cos(ba) * 0.055, Math.sin(ba) * 0.055, -0.68);
    gunMount.add(br);
  }
  const muzzleClamp = new THREE.Mesh(new THREE.CylinderGeometry(0.075, 0.075, 0.06, 10), darkMetal);
  muzzleClamp.rotation.x = Math.PI / 2;
  muzzleClamp.position.set(0, 0, -1.04);
  gunMount.add(muzzleClamp);
  bodyTiltPivot.add(gunMount);

  // Subtle side emblem accent stripes (desert gold military livery)
  addBox(bodyTiltPivot, 0.03, 0.1, 1.85, -1.21, -0.24, 0.7, tipStripeMat, false);
  addBox(bodyTiltPivot, 0.03, 0.1, 1.05, 1.21, -0.24, 1.3, tipStripeMat, false);

  // --- Sleek Sculpted MH-60 Forward Cockpit & Tapered Aerodynamic Nose Radome ---
  addBox(bodyTiltPivot, 2.04, 0.88, 1.56, 0, -0.24, -2.02, hullMat);
  const nosePts = [
    new THREE.Vector2(0.01, -1.72),
    new THREE.Vector2(0.24, -1.66),
    new THREE.Vector2(0.50, -1.44),
    new THREE.Vector2(0.76, -1.00),
    new THREE.Vector2(0.92, -0.44),
    new THREE.Vector2(0.98, 0.22),
    new THREE.Vector2(0.01, 0.22),
  ];
  const noseRadomeGeo = new THREE.LatheGeometry(nosePts, 24);
  noseRadomeGeo.rotateX(Math.PI / 2);
  noseRadomeGeo.scale(1.06, 0.42, 1.0);
  dogScaleUvs(noseRadomeGeo, 0.36, 0.36);
  const sculptedNose = new THREE.Mesh(noseRadomeGeo, hullMat);
  sculptedNose.position.set(0, -0.34, -2.58);
  sculptedNose.rotation.x = -0.06;
  sculptedNose.castShadow = true;
  sculptedNose.receiveShadow = true;
  bodyTiltPivot.add(sculptedNose);

  // Subtle flush matte-olive radar radome nose tip + slim aerodynamic pitot probes
  const radarCap = new THREE.Mesh(
    new THREE.SphereGeometry(0.25, 16, 12, 0, Math.PI * 2, 0, Math.PI * 0.5),
    trimMat
  );
  radarCap.scale.set(1.04, 0.52, 0.42);
  radarCap.rotation.x = -Math.PI / 2 - 0.06;
  radarCap.position.set(0, -0.44, -4.18);
  bodyTiltPivot.add(radarCap);

  for (const side of [-1, 1]) {
    const pitot = new THREE.Mesh(new THREE.CylinderGeometry(0.008, 0.013, 0.28, 6), darkMetal);
    pitot.rotation.x = Math.PI / 2 - 0.04;
    pitot.position.set(side * 0.72, -0.40, -3.52);
    bodyTiltPivot.add(pitot);
  }

  const upperCutter = new THREE.Mesh(new THREE.BoxGeometry(0.04, 0.26, 0.34), darkMetal);
  upperCutter.position.set(0, 1.02, -1.32);
  upperCutter.rotation.x = 0.55;
  bodyTiltPivot.add(upperCutter);
  const lowerCutter = new THREE.Mesh(new THREE.BoxGeometry(0.04, 0.26, 0.34), darkMetal);
  lowerCutter.position.set(0, -0.82, -2.85);
  lowerCutter.rotation.x = -0.45;
  bodyTiltPivot.add(lowerCutter);
  // SATCOM aerodynamic radome fairing
  const satDome = new THREE.Mesh(new THREE.SphereGeometry(0.32, 16, 10), trimMat);
  satDome.scale.set(1.0, 0.42, 1.15);
  satDome.position.set(0, 1.06, 1.62);
  bodyTiltPivot.add(satDome);

  // Cockpit Pilots Silhouettes, Cyclic Sticks & Amber Instrument Glare Shield
  addBox(bodyTiltPivot, 1.76, 0.16, 0.6, 0, 0.04, -2.42, darkMetal, false);
  addBox(bodyTiltPivot, 1.38, 0.08, 0.1, 0, 0.14, -2.44, cabinGlowMat, false);
  for (const px of [-0.46, 0.46]) {
    const pTorso = new THREE.Mesh(new THREE.BoxGeometry(0.38, 0.46, 0.24), darkMetal);
    pTorso.position.set(px, -0.1, -1.78);
    bodyTiltPivot.add(pTorso);
    const pHelmet = new THREE.Mesh(new THREE.SphereGeometry(0.16, 12, 10), trimMat);
    pHelmet.position.set(px, 0.26, -1.78);
    bodyTiltPivot.add(pHelmet);
    const pVisor = new THREE.Mesh(new THREE.BoxGeometry(0.2, 0.09, 0.12), canopyMat);
    pVisor.position.set(px, 0.26, -1.9);
    bodyTiltPivot.add(pVisor);
    const stick = new THREE.Mesh(new THREE.CylinderGeometry(0.018, 0.018, 0.34, 6), darkMetal);
    stick.position.set(px, -0.02, -2.14);
    stick.rotation.x = -0.22;
    bodyTiltPivot.add(stick);
  }

  // Sloped tinted armored cockpit canopy with multi-mullion steel frames
  const windshield = new THREE.Group();
  windshield.position.set(0, 0.34, -2.26);
  windshield.rotation.x = -0.58;
  addBox(windshield, 1.98, 0.08, 1.5, 0, 0, 0, canopyMat, false);
  addBox(windshield, 0.09, 0.12, 1.58, 0, 0.02, 0, darkMetal, false);
  addBox(windshield, 0.12, 0.12, 1.58, -0.96, 0.02, 0, darkMetal, false);
  addBox(windshield, 0.12, 0.12, 1.58, 0.96, 0.02, 0, darkMetal, false);
  addBox(windshield, 2.04, 0.12, 0.12, 0, 0.02, 0.74, darkMetal, false);
  addBox(windshield, 2.04, 0.12, 0.12, 0, 0.02, -0.74, darkMetal, false);
  bodyTiltPivot.add(windshield);

  // Side cockpit quarter windows
  addBox(bodyTiltPivot, 0.08, 0.68, 1.15, -1.03, 0.18, -1.65, canopyMat, false);
  addBox(bodyTiltPivot, 0.08, 0.68, 1.15, 1.03, 0.18, -1.65, canopyMat, false);

  // Under-nose stabilized FLIR EO/IR targeting turret mounted in gimbal U-yoke
  const flirYoke = new THREE.Mesh(new THREE.BoxGeometry(0.68, 0.12, 0.24), darkMetal);
  flirYoke.position.set(0, -0.58, -3.45);
  bodyTiltPivot.add(flirYoke);
  const flir = new THREE.Mesh(new THREE.SphereGeometry(0.28, 16, 12), darkMetal);
  flir.position.set(0, -0.78, -3.45);
  bodyTiltPivot.add(flir);
  const flirLens = new THREE.Mesh(new THREE.CylinderGeometry(0.11, 0.11, 0.12, 12), canopyMat);
  flirLens.rotation.x = Math.PI / 2;
  flirLens.position.set(0, -0.78, -3.71);
  bodyTiltPivot.add(flirLens);

  // --- Sculpted LatheGeometry T700 Turbine Engine Nacelles & Beveled Airfoil Stub Wings ---
  const nacellePts = [
    new THREE.Vector2(0.01, -1.22),
    new THREE.Vector2(0.28, -1.22),
    new THREE.Vector2(0.35, -1.30),
    new THREE.Vector2(0.42, -1.02),
    new THREE.Vector2(0.47, -0.35),
    new THREE.Vector2(0.45, 0.72),
    new THREE.Vector2(0.36, 1.32),
    new THREE.Vector2(0.24, 1.56),
    new THREE.Vector2(0.01, 1.56),
  ];
  const nacelleGeo = new THREE.LatheGeometry(nacellePts, 18);
  nacelleGeo.rotateX(Math.PI / 2);

  const airfoilShape = new THREE.Shape();
  airfoilShape.moveTo(-0.42, 0);
  airfoilShape.quadraticCurveTo(-0.15, 0.14, 0.44, 0.02);
  airfoilShape.quadraticCurveTo(-0.15, -0.09, -0.42, 0);
  const wingGeo = new THREE.ExtrudeGeometry(airfoilShape, {
    depth: 1.32,
    bevelEnabled: true,
    bevelThickness: 0.03,
    bevelSize: 0.02,
    bevelSegments: 2,
  });
  wingGeo.translate(0, 0, -0.66);
  wingGeo.rotateY(-Math.PI / 2);
  dogScaleUvs(wingGeo, 0.24, 0.24);

  const intakeCavityMat = new THREE.MeshBasicMaterial({ color: 0x050709 });
  for (const side of [-1, 1]) {
    const pod = new THREE.Mesh(nacelleGeo, hullMat);
    pod.position.set(side * 0.96, 1.15, 0.25);
    pod.castShadow = true;
    bodyTiltPivot.add(pod);
    const intake = new THREE.Mesh(new THREE.TorusGeometry(0.34, 0.075, 10, 18), darkMetal);
    intake.position.set(side * 0.96, 1.15, -1.04);
    bodyTiltPivot.add(intake);
    const intakeHole = new THREE.Mesh(new THREE.CircleGeometry(0.30, 16), intakeCavityMat);
    intakeHole.rotation.y = Math.PI;
    intakeHole.position.set(side * 0.96, 1.15, -1.01);
    bodyTiltPivot.add(intakeHole);
    const spinner = new THREE.Mesh(new THREE.ConeGeometry(0.11, 0.22, 12), trimMat);
    spinner.rotation.x = -Math.PI / 2;
    spinner.position.set(side * 0.96, 1.15, -1.08);
    bodyTiltPivot.add(spinner);
    const exhaust = new THREE.Mesh(new THREE.CylinderGeometry(0.24, 0.34, 0.56, 14), darkMetal);
    exhaust.rotation.x = Math.PI / 2;
    exhaust.position.set(side * 0.96, 1.17, 1.88);
    bodyTiltPivot.add(exhaust);

    // Sculpted airfoil weapon/aux fuel stub wing + sway pylon + domed tank pod
    const wing = new THREE.Mesh(wingGeo, hullMat);
    wing.position.set(side * 1.62, 0.16, 0.18);
    wing.rotation.z = side * -0.06;
    wing.castShadow = true;
    bodyTiltPivot.add(wing);
    const pylon = new THREE.Mesh(new THREE.BoxGeometry(0.08, 0.22, 0.72), darkMetal);
    pylon.position.set(side * 2.18, 0.1, 0.18);
    bodyTiltPivot.add(pylon);
    const auxPod = new THREE.Mesh(new THREE.CylinderGeometry(0.23, 0.23, 1.78, 18), trimMat);
    auxPod.rotation.x = Math.PI / 2;
    auxPod.position.set(side * 2.18, -0.06, 0.18);
    auxPod.castShadow = true;
    bodyTiltPivot.add(auxPod);
    for (const cz of [-0.89, 0.89]) {
      const cap = new THREE.Mesh(new THREE.SphereGeometry(0.23, 12, 10), darkMetal);
      cap.position.set(side * 2.18, -0.06, 0.18 + cz);
      bodyTiltPivot.add(cap);
    }
    for (const bz of [-0.45, 0.45]) {
      const band = new THREE.Mesh(new THREE.TorusGeometry(0.235, 0.025, 6, 16), darkMetal);
      band.position.set(side * 2.18, -0.06, 0.18 + bz);
      bodyTiltPivot.add(band);
    }
  }

  // --- Sleek Tapered Octagonal Tail Boom, Swept Vertical Fin & Stabilator ---
  const tailBoom = new THREE.Mesh(new THREE.CylinderGeometry(0.32, 0.54, 5.8, 8), hullMat);
  tailBoom.rotation.x = Math.PI / 2 + 0.06;
  tailBoom.rotation.y = Math.PI / 8;
  tailBoom.position.set(0, 0.46, 5.05);
  tailBoom.castShadow = true;
  bodyTiltPivot.add(tailBoom);

  for (const rz of [3.5, 5.4, 7.1]) {
    const r = rz === 3.5 ? 0.48 : rz === 5.4 ? 0.4 : 0.34;
    const rib = new THREE.Mesh(new THREE.TorusGeometry(r, 0.028, 6, 10), darkMetal);
    rib.position.set(0, 0.36 + (rz - 3.5) * 0.06, rz);
    bodyTiltPivot.add(rib);
  }

  const tailFinShape = new THREE.Shape();
  tailFinShape.moveTo(0, 0);
  tailFinShape.lineTo(1.15, 0);
  tailFinShape.lineTo(1.85, 2.35);
  tailFinShape.lineTo(0.88, 2.35);
  tailFinShape.closePath();
  const tailFinGeo = new THREE.ExtrudeGeometry(tailFinShape, {
    depth: 0.22,
    bevelEnabled: true,
    bevelThickness: 0.04,
    bevelSize: 0.03,
    bevelSegments: 2,
  });
  tailFinGeo.translate(0, 0, -0.11);
  tailFinGeo.rotateY(-Math.PI / 2);
  dogScaleUvs(tailFinGeo, 0.24, 0.24);
  const tailFin = new THREE.Mesh(tailFinGeo, hullMat);
  tailFin.position.set(0, 0.56, 7.65);
  tailFin.castShadow = true;
  bodyTiltPivot.add(tailFin);

  // Horizontal stabilator wings with winglets at tail base
  addBox(bodyTiltPivot, 3.65, 0.12, 0.84, 0, 0.42, 8.35, trimMat);
  addBox(bodyTiltPivot, 0.12, 0.52, 0.68, -1.82, 0.48, 8.35, darkMetal, false);
  addBox(bodyTiltPivot, 0.12, 0.52, 0.68, 1.82, 0.48, 8.35, darkMetal, false);

  // --- Heavy Tactical Landing Skids, Forged Elbow Joints & Angled Struts ---
  for (const side of [-1, 1]) {
    const skid = new THREE.Mesh(new THREE.CylinderGeometry(0.095, 0.095, 5.4, 12), darkMetal);
    skid.rotation.x = Math.PI / 2;
    skid.position.set(side * 1.44, -1.56, -0.15);
    skid.castShadow = true;
    bodyTiltPivot.add(skid);
    // Smooth elbow sphere sealing skid tip seamlessly to upturned ski toe
    const elbow = new THREE.Mesh(new THREE.SphereGeometry(0.098, 10, 8), darkMetal);
    elbow.position.set(side * 1.44, -1.56, -2.85);
    bodyTiltPivot.add(elbow);
    const toe = new THREE.Mesh(new THREE.CylinderGeometry(0.08, 0.095, 0.86, 12), darkMetal);
    toe.rotation.x = Math.PI / 2 + 0.62;
    toe.position.set(side * 1.44, -1.31, -3.20);
    bodyTiltPivot.add(toe);
    for (const sz of [-1.25, 1.05]) {
      const strut = new THREE.Mesh(new THREE.CylinderGeometry(0.07, 0.07, 0.96, 10), darkMetal);
      strut.position.set(side * 1.18, -1.16, sz);
      strut.rotation.z = side * 0.42;
      bodyTiltPivot.add(strut);
    }
  }

  // --- Strobing Navigation & Anti-Collision Beacons ---
  const redLight = new THREE.Mesh(new THREE.SphereGeometry(0.11, 8, 8), navRedMat);
  redLight.position.set(-2.12, 0.24, 0.12);
  bodyTiltPivot.add(redLight);

  const greenLight = new THREE.Mesh(new THREE.SphereGeometry(0.11, 8, 8), navGreenMat);
  greenLight.position.set(2.12, 0.24, 0.12);
  bodyTiltPivot.add(greenLight);

  const tailBeacon = new THREE.Mesh(new THREE.SphereGeometry(0.13, 8, 8), beaconMat);
  tailBeacon.position.set(0, 2.86, 9.18);
  bodyTiltPivot.add(tailBeacon);

  const bellyBeacon = new THREE.Mesh(new THREE.SphereGeometry(0.11, 8, 8), beaconMat);
  bellyBeacon.position.set(0, -0.98, 1.65);
  bodyTiltPivot.add(bellyBeacon);

  // --- Dual Nose Searchlights, Additive Lens Halos & Soft Volumetric Beams ---
  const searchlightGroup = new THREE.Group();
  const haloCanvas = document.createElement('canvas');
  haloCanvas.width = 64;
  haloCanvas.height = 64;
  const hCtx = haloCanvas.getContext('2d');
  if (hCtx) {
    const grad = hCtx.createRadialGradient(32, 32, 0, 32, 32, 32);
    grad.addColorStop(0.0, 'rgba(255, 250, 224, 0.98)');
    grad.addColorStop(0.26, 'rgba(255, 218, 148, 0.54)');
    grad.addColorStop(0.62, 'rgba(255, 196, 108, 0.14)');
    grad.addColorStop(1.0, 'rgba(255, 180, 80, 0)');
    hCtx.fillStyle = grad;
    hCtx.fillRect(0, 0, 64, 64);
  }
  const haloTex = new THREE.CanvasTexture(haloCanvas);
  const haloMat = new THREE.SpriteMaterial({
    map: haloTex,
    transparent: true,
    opacity: 0.9,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
  });
  const coneMat = new THREE.MeshBasicMaterial({
    color: 0xffdf9e,
    transparent: true,
    opacity: 0.042,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
    side: THREE.DoubleSide,
  });
  for (const sx of [-0.62, 0.62]) {
    addBox(bodyTiltPivot, 0.24, 0.18, 0.14, sx, -0.68, -2.95, headlightMat, false);
    const halo = new THREE.Sprite(haloMat);
    halo.position.set(sx, -0.68, -3.12);
    halo.scale.set(1.55, 1.25, 1);
    searchlightGroup.add(halo);
    const beam = new THREE.Mesh(new THREE.ConeGeometry(1.9, 12.5, 14, 1, true), coneMat);
    beam.position.set(sx, -4.4, -7.8);
    beam.rotation.x = Math.PI * 0.68;
    searchlightGroup.add(beam);
  }
  bodyTiltPivot.add(searchlightGroup);

  // --- Spinning 4-Blade Main Rotor with Swashplate Hub & 512px Motion-Blur Disc ---
  const mast = new THREE.Mesh(new THREE.CylinderGeometry(0.18, 0.26, 0.88, 14), darkMetal);
  mast.position.set(0, 1.78, -0.1);
  bodyTiltPivot.add(mast);
  const swashplate = new THREE.Mesh(new THREE.CylinderGeometry(0.36, 0.36, 0.08, 14), trimMat);
  swashplate.position.set(0, 1.72, -0.1);
  bodyTiltPivot.add(swashplate);

  const mainRotor = new THREE.Group();
  mainRotor.position.set(0, 2.24, -0.1);
  const hub = new THREE.Mesh(new THREE.CylinderGeometry(0.5, 0.44, 0.26, 14), darkMetal);
  mainRotor.add(hub);
  const hubCap = new THREE.Mesh(new THREE.SphereGeometry(0.32, 12, 8), trimMat);
  hubCap.scale.set(1, 0.38, 1);
  hubCap.position.y = 0.14;
  mainRotor.add(hubCap);
  for (let i = 0; i < 4; i++) {
    const bladePivot = new THREE.Group();
    bladePivot.rotation.y = (i * Math.PI) / 2;
    const link = new THREE.Mesh(new THREE.CylinderGeometry(0.03, 0.03, 0.56, 6), darkMetal);
    link.position.set(0.18, -0.22, 0.24);
    bladePivot.add(link);
    const blade = new THREE.Mesh(new THREE.BoxGeometry(0.4, 0.045, 7.6), bladeMat);
    blade.position.set(0, 0.02, 3.85);
    bladePivot.add(blade);
    const leadEdge = new THREE.Mesh(new THREE.BoxGeometry(0.08, 0.048, 7.6), trimMat);
    leadEdge.position.set(0.17, 0.02, 3.85);
    bladePivot.add(leadEdge);
    const tip = new THREE.Mesh(new THREE.BoxGeometry(0.42, 0.052, 0.52), tipStripeMat);
    tip.position.set(0, 0.02, 7.4);
    bladePivot.add(tip);
    mainRotor.add(bladePivot);
  }

  // Ultra-crisp 512px radial motion-blur rotor disc
  const blurCanvas = document.createElement('canvas');
  blurCanvas.width = 512;
  blurCanvas.height = 512;
  const bCtx = blurCanvas.getContext('2d');
  if (bCtx) {
    bCtx.clearRect(0, 0, 512, 512);
    const rGrad = bCtx.createRadialGradient(256, 256, 36, 256, 256, 252);
    rGrad.addColorStop(0.0, 'rgba(30, 34, 38, 0.08)');
    rGrad.addColorStop(0.28, 'rgba(36, 40, 42, 0.3)');
    rGrad.addColorStop(0.84, 'rgba(42, 46, 48, 0.24)');
    rGrad.addColorStop(0.94, 'rgba(228, 190, 98, 0.42)');
    rGrad.addColorStop(1.0, 'rgba(228, 190, 98, 0.0)');
    bCtx.fillStyle = rGrad;
    bCtx.beginPath();
    bCtx.arc(256, 256, 252, 0, Math.PI * 2);
    bCtx.fill();
    for (let s = 0; s < 4; s++) {
      bCtx.save();
      bCtx.translate(256, 256);
      bCtx.rotate((s * Math.PI) / 2);
      const streak = bCtx.createLinearGradient(0, 0, 42, 0);
      streak.addColorStop(0, 'rgba(22, 24, 26, 0.0)');
      streak.addColorStop(0.5, 'rgba(22, 24, 26, 0.28)');
      streak.addColorStop(1, 'rgba(22, 24, 26, 0.0)');
      bCtx.fillStyle = streak;
      bCtx.fillRect(-20, 24, 42, 224);
      bCtx.restore();
    }
  }
  const blurTex = new THREE.CanvasTexture(blurCanvas);
  blurTex.colorSpace = THREE.SRGBColorSpace;
  const mainRotorBlurMat = new THREE.MeshBasicMaterial({
    map: blurTex,
    transparent: true,
    opacity: 0.82,
    depthWrite: false,
    side: THREE.DoubleSide,
  });
  const blurDisc = new THREE.Mesh(new THREE.PlaneGeometry(15.6, 15.6), mainRotorBlurMat);
  blurDisc.rotation.x = -Math.PI / 2;
  blurDisc.position.y = 0.01;
  mainRotor.add(blurDisc);
  bodyTiltPivot.add(mainRotor);

  // --- Spinning Scissor X-Style Anti-Torque Tail Rotor ---
  const tailRotor = new THREE.Group();
  tailRotor.position.set(0.32, 2.38, 8.95);
  const tailHub = new THREE.Mesh(new THREE.CylinderGeometry(0.16, 0.16, 0.26, 12), darkMetal);
  tailHub.rotation.z = Math.PI / 2;
  tailRotor.add(tailHub);
  const scissorAngles = [0, 0.45, Math.PI, Math.PI + 0.45];
  for (const ang of scissorAngles) {
    const tb = new THREE.Mesh(new THREE.BoxGeometry(0.036, 0.18, 1.56), bladeMat);
    tb.rotation.x = ang;
    tb.position.set(0.08, Math.sin(ang) * 0.72, Math.cos(ang) * 0.72);
    tailRotor.add(tb);
    const tip = new THREE.Mesh(new THREE.BoxGeometry(0.04, 0.19, 0.18), tipStripeMat);
    tip.rotation.x = ang;
    tip.position.set(0.08, Math.sin(ang) * 1.44, Math.cos(ang) * 1.44);
    tailRotor.add(tip);
  }
  bodyTiltPivot.add(tailRotor);

  // --- Multi-Segment Articulated Extraction Fast-Rope & Carabiner ---
  // Anchored inside the open right troop doorway so operator drops in cleanly below the skid line
  const ropePivot = new THREE.Group();
  ropePivot.position.set(1.06, 0.45, 0.15);
  ropePivot.visible = false;
  root.add(ropePivot);

  const ropeSegments: THREE.Group[] = [];
  const segCount = 11;
  const segLen = 0.78;
  let parentNode: THREE.Group = ropePivot;
  for (let i = 0; i < segCount; i++) {
    const segGroup = new THREE.Group();
    if (i > 0) segGroup.position.set(0, -segLen, 0);
    const segMesh = new THREE.Mesh(
      new THREE.CylinderGeometry(0.044, 0.046, segLen + 0.04, 8),
      ropeMat
    );
    segMesh.position.set(0, -segLen * 0.5, 0);
    segMesh.castShadow = true;
    segGroup.add(segMesh);
    // Subtle dark rubberized grip collar every other segment
    if (i >= segCount - 4 && i % 2 === 1) {
      const collar = new THREE.Mesh(new THREE.CylinderGeometry(0.06, 0.06, 0.12, 8), darkMetal);
      collar.position.set(0, -segLen * 0.5, 0);
      segGroup.add(collar);
    }
    parentNode.add(segGroup);
    ropeSegments.push(segGroup);
    parentNode = segGroup;
  }

  // Heavy gold-anodized steel grab D-ring / carabiner harness loop at the bottom of the rope
  const carabiner = new THREE.Mesh(new THREE.TorusGeometry(0.14, 0.03, 8, 16), carabinerMat);
  carabiner.position.set(0, -segLen - 0.08, 0);
  parentNode.add(carabiner);

  // Soft knot weight ball right above D-ring for silhouette clarity
  const knot = new THREE.Mesh(new THREE.SphereGeometry(0.088, 10, 8), ropeMat);
  knot.position.set(0, -segLen + 0.06, 0);
  parentNode.add(knot);

  const ropeGrabAnchor = new THREE.Object3D();
  ropeGrabAnchor.position.set(0, -segLen - 0.08, 0);
  parentNode.add(ropeGrabAnchor);

  // Soft ambient shadow cast directly beneath low helicopter hover (optional helper)
  const hoverShadow = new THREE.Mesh(
    new THREE.PlaneGeometry(6.8, 11.5),
    new THREE.MeshBasicMaterial({
      map: contactShadowTex,
      transparent: true,
      opacity: 0.28,
      depthWrite: false,
    })
  );
  hoverShadow.rotation.x = -Math.PI / 2;
  hoverShadow.position.y = -0.05;
  hoverShadow.visible = false; // Engine positions ground downdraftRing directly on terrain
  root.add(hoverShadow);

  return {
    root,
    bodyTiltPivot,
    mainRotor,
    mainRotorBlurMat,
    tailRotor,
    ropePivot,
    ropeSegments,
    ropeGrabAnchor,
    searchlightGroup,
    navRedMat,
    navGreenMat,
    beaconMat,
    downdraftRing,
    downdraftMat,
  };
}
