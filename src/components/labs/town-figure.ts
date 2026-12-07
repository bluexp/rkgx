const coats = ["#a85e43", "#58727b", "#647d5b", "#b37d40", "#746a83", "#a95645", "#547180"];
const skins = ["#eab98d", "#f5c9a3", "#c59170", "#eebc95", "#cb9772"];
const hairs = ["#38271f", "#4f3829", "#2c2420", "#673d31"];
const haircuts = ["short", "bob", "bun"];

export function townFigureAppearance(seed: number) {
  return {
    haircut: haircuts[seed % haircuts.length],
    style: {
      "--coat": coats[(seed >>> 4) % coats.length],
      "--skin": skins[(seed >>> 9) % skins.length],
      "--hair": hairs[(seed >>> 13) % hairs.length],
      "--delay": `${-(seed % 11) / 2}s`,
    },
  };
}

export function paintTownFigure(actor: HTMLElement, seed: number) {
  const { haircut, style } = townFigureAppearance(seed);
  actor.dataset.townLook = haircut;
  for (const [property, value] of Object.entries(style)) actor.style.setProperty(property, value);
}
