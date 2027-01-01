// Drone classes. SI units. Layout: 4 arms in X; coax:true puts two counter-rotating motors on each arm (X8).
export const DRONES = {
  s250: {
    id: 's250', name: 'זרזיר', cls: '250 גר׳', tag: 'קומפקטי, 4 מנועים', mass: 0.249, arm: 0.12, coax: false, prop: 0.076,
    twr: 2.15, tau: 0.035, J: [0.00052, 0.00085, 0.00052], kYaw: 0.011, yawDrag: 0.00042,
    rate: 11, att: 7, yawRate: [0.9, 1.5, 2.2], yawAcc: 9,
    speed: [5, 10, 16], tilt: [18, 27, 38], up: [2, 4, 5], down: [1.5, 3, 4.5], acc: [3, 5.5, 9],
    endurance: 32, cells: 2, windMax: 10.5, zoom: 4, thermal: false, spot: false, cargo: 0, chute: false,
    size: [0.27, 0.085, 0.25], leg: 0.045, chase: 1.25, hoverRpm: 9200, pitch: 1.0
  },
  s4: {
    id: 's4', name: 'בז', cls: '4 ק״ג', tag: 'תצפית, 4 מנועים', mass: 4.0, arm: 0.335, coax: false, prop: 0.2,
    twr: 2.4, tau: 0.05, J: [0.085, 0.15, 0.085], kYaw: 0.022, yawDrag: 0.024,
    rate: 9, att: 5.5, yawRate: [0.7, 1.3, 1.9], yawAcc: 6,
    speed: [5, 12, 22], tilt: [16, 26, 36], up: [2, 4, 6], down: [1.5, 3, 5], acc: [2.5, 5, 8],
    endurance: 40, cells: 12, windMax: 12, zoom: 28, thermal: true, spot: true, cargo: 0, chute: true,
    size: [0.75, 0.3, 0.75], leg: 0.2, chase: 2.7, hoverRpm: 4600, pitch: 0.62
  },
  s30: {
    id: 's30', name: 'עיט', cls: '30 ק״ג', tag: 'מטען, 4 זוגות כפולים', mass: 30, arm: 0.95, coax: true, prop: 0.42,
    twr: 2.5, tau: 0.09, J: [3.6, 6.4, 3.6], kYaw: 0.05, yawDrag: 0.9,
    rate: 6.5, att: 3.6, yawRate: [0.5, 0.9, 1.3], yawAcc: 3,
    speed: [5, 11, 19], tilt: [13, 21, 30], up: [1.5, 3, 5], down: [1.5, 2.5, 3.5], acc: [2, 3.8, 5.8],
    endurance: 24, cells: 14, windMax: 12, zoom: 10, thermal: true, spot: true, cargo: 10, chute: true,
    size: [2.1, 0.8, 2.1], leg: 0.55, chase: 7, hoverRpm: 2400, pitch: 0.36
  },
  s200: {
    id: 's200', name: 'נשר', cls: '200 ק״ג', tag: 'הרמה כבדה, 4 זוגות כפולים', mass: 200, arm: 1.65, coax: true, prop: 0.78,
    twr: 2.4, tau: 0.12, J: [72, 130, 72], kYaw: 0.085, yawDrag: 26,
    rate: 4.6, att: 2.5, yawRate: [0.35, 0.65, 0.9], yawAcc: 1.8,
    speed: [4, 10, 17], tilt: [10, 17, 25], up: [1.2, 2.5, 4], down: [1, 2, 3], acc: [1.5, 2.8, 4.2],
    endurance: 20, cells: 18, windMax: 13, zoom: 10, thermal: true, spot: true, cargo: 60, chute: true,
    size: [3.6, 1.35, 3.6], leg: 0.95, chase: 12, hoverRpm: 1400, pitch: 0.22
  }
};
export const ORDER = ['s250', 's4', 's30', 's200'];
// Arm positions in body frame: +x right, -z forward. Same order everywhere (HUD, model, allocation).
export const ARMS = [
  { n: 'קדמי ימני', sx: 1, sz: -1, spin: 1 },
  { n: 'קדמי שמאלי', sx: -1, sz: -1, spin: -1 },
  { n: 'אחורי שמאלי', sx: -1, sz: 1, spin: 1 },
  { n: 'אחורי ימני', sx: 1, sz: 1, spin: -1 }
];
