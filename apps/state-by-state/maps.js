"use strict";

function puzzleMap(config) {
  const phaseTitles = ["International borders", "Other " + config.plural, "Smallest " + config.plural];
  const phases = phaseTitles.map(title => ({ title, ids: [] }));
  const smallest = new Set(config.smallest);
  const borders = new Set(config.borders);
  for (const { id } of config.pieces) {
    phases[smallest.has(id) ? 2 : borders.has(id) ? 0 : 1].ids.push(id);
  }
  return {
    ...config,
    phases,
    piecesById: new Map(config.pieces.map(piece => [piece.id, piece])),
    phaseById: new Map(phases.flatMap(phase => phase.ids.map(id => [id, phase]))),
  };
}

const puzzleMaps = {
  "united-states": puzzleMap({
    title: "United States",
    boardTitle: "U.S. puzzle map",
    plural: "states",
    pieces: window.stateShapes,
    outline: window.usOutline,
    fullView: [0, -4, 975, 628],
    closeup: [748, 31, 223, 263],
    zoomTitle: "Zoom Northeast",
    insets: true,
    storageKey: "state-by-state:v2",
    legacyStorageKey: "state-by-state:v1",
    sourceName: "U.S. Atlas",
    sourceUrl: "https://github.com/topojson/us-atlas",
    // Canada and Mexico, including official boundaries across rivers and lakes.
    borders: ["02", "04", "06", "16", "23", "26", "27", "30", "33", "35", "36", "38", "39", "42", "48", "50", "53"],
    // The ten smallest states by Census total area.
    smallest: ["09", "10", "15", "24", "25", "33", "34", "44", "50", "54"],
  }),
  bangladesh: puzzleMap({
    title: "Bangladesh",
    boardTitle: "Bangladesh puzzle map",
    plural: "districts",
    pieces: window.districtShapes,
    outline: window.bdOutline,
    fullView: [0, 0, 483, 647],
    closeup: [143, 222, 219, 234],
    zoomTitle: "Zoom Central",
    insets: false,
    storageKey: "state-by-state:bangladesh:v1",
    sourceName: "geoBoundaries · BBS and OCHA",
    sourceUrl: "https://www.geoboundaries.org/api/current/gbOpen/BGD/ADM2/",
    // Districts adjoining India or Myanmar, including Rangamati, which adjoins both.
    borders: [
      "bandarban", "brahmanbaria", "chapainawabganj", "chattogram", "chuadanga", "coxs-bazar",
      "cumilla", "dinajpur", "feni", "habiganj", "jamalpur", "jashore", "jhenaidah", "joypurhat",
      "khagrachhari", "kurigram", "kushtia", "lalmonirhat", "meherpur", "moulvibazar", "mymensingh",
      "naogaon", "netrokona", "nilphamari", "panchagarh", "rajshahi", "rangamati", "satkhira",
      "sherpur", "sunamganj", "sylhet", "thakurgaon",
    ],
    // The ten smallest districts by total area in Bangladesh BBS Table 2.02.
    smallest: ["narayanganj", "jhalokathi", "meherpur", "narail", "feni", "munshiganj", "joypurhat", "magura", "rajbari", "madaripur"],
  }),
};
