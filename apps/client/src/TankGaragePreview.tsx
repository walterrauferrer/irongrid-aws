import React, { useEffect, useRef } from 'react';
import * as THREE from 'three';
import type { TankClass, Team } from '@irongrid/shared';
import { buildWunderwaffeTank } from './game/tankModels';

interface TankGaragePreviewProps {
  tankClass: TankClass;
  team: Team;
}

/**
 * Live interactive 3D WoTB-style Garage turntable in the Hangar Lobby.
 * Drag horizontally to orbit the tank 360 degrees.
 */
export function TankGaragePreview({ tankClass, team }: TankGaragePreviewProps): React.ReactElement {
  const hostRef = useRef<HTMLDivElement | null>(null);
  const orbitRef = useRef({ yaw: 0.72, dragging: false, lastX: 0 });

  useEffect(() => {
    const container = hostRef.current;
    if (!container) return;

    const w = container.clientWidth || 560;
    const h = container.clientHeight || 290;

    const scene = new THREE.Scene();
    scene.background = new THREE.Color(0x0c1320);
    scene.fog = new THREE.Fog(0x0c1320, 14, 34);

    const camera = new THREE.PerspectiveCamera(42, w / h, 0.1, 80);
    const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: false });
    renderer.setSize(w, h);
    renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    renderer.shadowMap.enabled = true;
    renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.25;
    container.appendChild(renderer.domElement);

    // Dramatic military hangar spotlighting
    scene.add(new THREE.HemisphereLight(0xdbeafe, 0x1e293b, 0.85));

    const keyLight = new THREE.SpotLight(0xfff1d6, 55, 30, Math.PI / 4, 0.45, 1.3);
    keyLight.position.set(6.5, 9.5, 7.5);
    keyLight.castShadow = true;
    keyLight.shadow.mapSize.set(1024, 1024);
    scene.add(keyLight);

    const rimLight = new THREE.DirectionalLight(team === 'axis' ? 0xf87171 : 0xa3e635, 0.85);
    rimLight.position.set(-7, 4.5, -6);
    scene.add(rimLight);

    // Armored concrete hangar floor + rotating turntable ring
    const floor = new THREE.Mesh(
      new THREE.CircleGeometry(18, 40),
      new THREE.MeshStandardMaterial({ color: 0x161f2e, roughness: 0.85, metalness: 0.15 })
    );
    floor.rotation.x = -Math.PI / 2;
    floor.receiveShadow = true;
    scene.add(floor);

    const pedestal = new THREE.Mesh(
      new THREE.CylinderGeometry(4.3, 4.7, 0.22, 36),
      new THREE.MeshStandardMaterial({ color: 0x243044, roughness: 0.65, metalness: 0.45 })
    );
    pedestal.position.y = 0.11;
    pedestal.receiveShadow = true;
    scene.add(pedestal);

    const glowRing = new THREE.Mesh(
      new THREE.RingGeometry(4.2, 4.38, 48),
      new THREE.MeshBasicMaterial({
        color: team === 'axis' ? 0xef4444 : 0x84cc16,
        side: THREE.DoubleSide,
        transparent: true,
        opacity: 0.8,
      })
    );
    glowRing.rotation.x = -Math.PI / 2;
    glowRing.position.y = 0.23;
    scene.add(glowRing);

    const rig = buildWunderwaffeTank(tankClass, team, false);
    rig.root.position.y = 0.22;
    scene.add(rig.root);

    const camDist = tankClass === 'heavy' ? 10.6 : tankClass === 'light' ? 7.2 : 8.8;
    const camY = tankClass === 'heavy' ? 3.8 : 2.95;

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
      const nh = container.clientHeight || 290;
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
        orbitRef.current.yaw += dt * 0.34;
      }
      // Gentle turret sweep showcase for turreted classes
      if (tankClass !== 'td') {
        rig.turretPivot.rotation.y = Math.sin(now * 0.00055) * 0.28;
      }

      const yaw = orbitRef.current.yaw;
      camera.position.set(Math.sin(yaw) * camDist, camY, Math.cos(yaw) * camDist);
      camera.lookAt(0, tankClass === 'heavy' ? 1.55 : 1.15, 0);
      renderer.render(scene, camera);
    };
    animate();

    return () => {
      cancelAnimationFrame(raf);
      renderer.domElement.removeEventListener('mousedown', onDown);
      window.removeEventListener('mousemove', onMove);
      window.removeEventListener('mouseup', onUp);
      window.removeEventListener('resize', onResize);
      renderer.dispose();
      if (renderer.domElement.parentElement === container) {
        container.removeChild(renderer.domElement);
      }
    };
  }, [tankClass, team]);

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
