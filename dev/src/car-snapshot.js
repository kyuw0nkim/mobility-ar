// 나만의 차 한 장 사진 (3/4 각도, 투명 배경). 잠깐 GPU 연결을 만들어 그리고 바로 돌려준다
import * as THREE from 'three';
import { makeDrawnCar, carEnvironment, forgetEnvironment } from './car-model.js';
import { disposeObject } from './scene.js';

export function carSnapshot(painted, { w = 900, h = 640, ang = -2.2, dist = 25 } = {}) {
  const canvas = document.createElement('canvas');
  canvas.width = w; canvas.height = h;
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: true, preserveDrawingBuffer: true });
  renderer.localClippingEnabled = true; // 몸체 위·아래 나누기: 없으면 창문 뒤로 아래쪽 몸체가 겹쳐 안쪽이 안 비침
  try {
    const scene = new THREE.Scene();
    scene.add(new THREE.HemisphereLight(0xffffff, 0x667788, 1.8));
    const sun = new THREE.DirectionalLight(0xffffff, 1.6); sun.position.set(-2, -3, 6); scene.add(sun);
    const camera = new THREE.PerspectiveCamera(28, w / h, 0.1, 100);
    camera.up.set(0, 0, 1);
    const car = makeDrawnCar({ length: 10 }, painted, { envMap: carEnvironment(renderer) });
    scene.add(car);
    const H = car.userData.shape.H;
    camera.position.set(Math.cos(ang) * dist, Math.sin(ang) * dist, 8 * dist / 25);
    camera.lookAt(0, 0, H * 0.42);
    renderer.render(scene, camera);
    const url = canvas.toDataURL('image/png');
    disposeObject(car);
    return url;
  } finally {
    forgetEnvironment(renderer);
    renderer.dispose();
    try { renderer.forceContextLoss(); } catch (e) { /* 무시 */ }
  }
}
