const outdoorScenes = [
  { name: "书屋花园", image: "study-town-sky.webp" },
  { name: "湖畔长廊", image: "town-lake-sky.webp" },
  { name: "山间书院", image: "town-mountain-sky.webp" },
  { name: "海风灯塔", image: "town-coast-sky.webp" },
  { name: "古城街巷", image: "town-old-town-sky.webp" },
  { name: "星夜营地", image: "town-night-sky.webp" },
] as const;

const studyRooms = [
  { name: "晨光自习室", image: "town-study-room-sky.webp", room: "daylight" },
  { name: "灯下研习室", image: "town-workshop-sky.webp", room: "lamplight" },
] as const;

export const townScenes = [...outdoorScenes, ...studyRooms] as const;
export const guideScene = { name: "小镇导览厅", image: "town-guide-hall-furnished-sky.webp", room: "guide" } as const;
export const guideSceneIndex = townScenes.length;
export const outdoorSceneCount = outdoorScenes.length;
export const studyRoomCount = studyRooms.length;
export const townStudyHours = 2;
export const townCheckinMinutes = 5;

export const studyDesks = [
  [15, 47], [38, 50], [61, 46], [85, 49],
  [13, 62], [36, 65], [63, 61], [88, 64],
  [16, 77], [40, 80], [64, 76], [86, 79],
  [12, 91], [38, 93], [62, 90], [87, 92],
].map(([x, y]) => ({ x, y }));

// Spread early arrivals across the room before filling the second seat at each desk.
const deskOrder = [5, 10, 3, 12, 7, 2, 9, 15, 0, 11, 6, 13, 1, 14, 4, 8];
export const studySeats = [0, 1].flatMap((pass) => deskOrder.map((desk, index) => {
  const { x, y } = studyDesks[desk];
  return [x + ((index + pass) % 2 === 0 ? -3.7 : 3.7), y];
}));
