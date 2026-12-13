import React, { useEffect, useRef } from 'react';
import * as THREE from 'three';
import type { TankClass, Team } from '@irongrid/shared';
import { createBattlefieldEnvMap, getConcretePbr } from './game/pbrTextures';
import { buildWunderwaffeTank } from './game/tankModels';
import { TANK_CAMOS, type TankCamoId } from './playerPrefs';

interface TankGaragePreviewProps {
  tankClass: TankClass;
  team: Team;
  camo?: TankCamoId;
}

/**
 * Live interactive 3D PBR Hangar turntable in the Lobby with PMREM environment reflections.
 */
export function TankGaragePreview({
  tankClass,
  team,
  camo = 'standard',
}: TankGaragePreviewProps): React.ReactElement {
  const hostRef = useRef<HTMLDivElement | null>(null);
  const orbitRef = useRef({ yaw: 0.72, dragging: false, lastX: 0 });

  useEffect(() => {
    const container = hostRef.current;
    if (!container) return;

    const w = container.clientWidth || 560;
    const h = container.clientHeight || 295;

    const scene = new THREE.Scene();
    scene.background = new THREE.Color(0x161f2e);
    scene.fog = new THREE.Fog(0x161f2e, 16, 38);

    const camera = new THREE.PerspectiveCamera(38, w / h, 0.1, 80);
    const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: false });
    renderer.setSize(w, h);
    renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    renderer.shadowMap.enabled = true;
    renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.32;
    container.appendChild(renderer.domElement);

    const envMap = createBattlefieldEnvMap(renderer, true);
    scene.environment = envMap;

    scene.add(new THREE.HemisphereLight(0xf1f5f9, 0x33302c, 1.15));

    const sunKey = new THREE.DirectionalLight(0xfff5e0, 2.2);
    sunKey.position.set(8.5, 11.5, 8.5);
    sunKey.castShadow = true;
    sunKey.shadow.mapSize.set(1024, 1024);
    sunKey.shadow.bias = -0.0005;
    scene.add(sunKey);

    const rimLight = new THREE.DirectionalLight(team === 'axis' ? 0xfca5a5 : 0xbef264, 0.85);
    rimLight.position.set(-8.5, 5.5, -7.5);
    scene.add(rimLight);

    const concrete = getConcretePbr();
    const floor = new THREE.Mesh(
      new THREE.CircleGeometry(18, 40),
      new THREE.MeshStandardMaterial({
        map: concrete.map,
        bumpMap: concrete.bumpMap,
        bumpScale: 0.08,
        color: 0x3f434a,
        roughness: 0.88,
        metalness: 0.12,
      })
    );
    floor.rotation.x = -Math.PI / 2;
    floor.receiveShadow = true;
    scene.add(floor);

    const pedestal = new THREE.Mesh(
      new THREE.CylinderGeometry(4.4, 4.8, 0.22, 36),
      new THREE.MeshStandardMaterial({ color: 0x2a313c, roughness: 0.65, metalness: 0.5 })
    );
    pedestal.position.y = 0.11;
    pedestal.receiveShadow = true;
    scene.add(pedestal);

    const glowRing = new THREE.Mesh(
      new THREE.RingGeometry(4.3, 4.46, 48),
      new THREE.MeshBasicMaterial({
        color: team === 'axis' ? 0xef4444 : 0x84cc16,
        side: THREE.DoubleSide,
        transparent: true,
        opacity: 0.78,
      })
    );
    glowRing.rotation.x = -Math.PI / 2;
    glowRing.position.y = 0.23;
    scene.add(glowRing);

    const rig = buildWunderwaffeTank(tankClass, team, false);
    const camoCfg = TANK_CAMOS[camo] ?? TANK_CAMOS.standard;
    if (camoCfg.tintHex !== null) {
      rig.primaryMaterial.color.setHex(camoCfg.tintHex);
    }
    if (camoCfg.emissiveHex) {
      rig.primaryMaterial.emissive.setHex(camoCfg.emissiveHex);
      rig.primaryMaterial.emissiveIntensity = 0.36;
    }
    rig.root.position.y = 0.22;
    scene.add(rig.root);

    const camDist = tankClass === 'heavy' ? 10.6 : tankClass === 'light' ? 7.2 : 8.8;
    const camY = tankClass === 'heavy' ? 3.85 : 2.95;

    const onDown = (e: MouseEvent): void => {
      orbitRef.current.dragging = true;
      orbitRef.current.lastX = e.clientX;
    };
    const onMove = (e: MouseEvent): void => {
      if (!orbitRef.current.dragging) return;
      const dx = e.clientX - orbitRef.current.lastX;
      orbitRef.current.lastX = e.clientX;
      orbitRef.current.yaw -= dx * 0.01;
    };
    const onUp = (): void => {
      orbitRef.current.dragging = false;
    };
    const onResize = (): void => {
      const nw = container.clientWidth || 560;
      const nh = container.clientHeight || 295;
      camera.aspect = nw / nh;
      camera.updateProjectionMatrix();
      renderer.setSize(nw, nh);
    };

    renderer.domElement.addEventListener('mousedown', onDown);
    window.addEventListener('mousemove', onMove);
    window.addEventListener('mouseup', onUp);
    window.addEventListener('resize', onResize);

    let raf = 0;
    let last = performance.now();
    const animate = (): void => {
      raf = requestAnimationFrame(animate);
      const now = performance.now();
      const dt = Math.min(0.05, (now - last) / 1000);
      last = now;

      if (!orbitRef.current.dragging) {
        orbitRef.current.yaw += dt * 0.3;
      }
      if (tankClass !== 'td') {
        rig.turretPivot.rotation.y = Math.sin(now * 0.0005) * 0.26;
      }

      const yaw = orbitRef.current.yaw;
      camera.position.set(Math.sin(yaw) * camDist, camY, Math.cos(yaw) * camDist);
      camera.lookAt(0, tankClass === 'heavy' ? 1.55 : 1.15, 0);
      renderer.render(scene, camera);
    };
    animate();

    return () => {
      cancelAnimationFrame(raf);
      envMap.dispose();
      renderer.domElement.removeEventListener('mousedown', onDown);
      window.removeEventListener('mousemove', onMove);
      window.removeEventListener('mouseup', onUp);
      window.removeEventListener('resize', onResize);
      renderer.dispose();
      if (renderer.domElement.parentElement === container) {
        container.removeChild(renderer.domElement);
      }
    };
  }, [tankClass, team, camo]);

  return (
    <div
      ref={hostRef}
      style={{
        width: '100%',
        height: 295,
        borderRadius: 12,
        overflow: 'hidden',
        cursor: 'grab',
        border: '1px solid #334155',
        position: 'relative',
      }}
      title="Arrastrá para rotar el tanque 360°"
    />
  );
}
