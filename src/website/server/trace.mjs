const step = {
  id: "step_follow",
  type: "follow",
  label: "pages flow",
  from: {
    step: "step_start",
    list: "pages",
    urlField: ""
  },
  sampleUrl: "",
  fields: {}
};

const stepResults = {
  "step_start": {
    "pages": [
      "https://i.imgur.com/pT1gR2m.png",
      "https://i.imgur.com/Xqrl3Ro.png"
    ]
  }
};

const from = step.from || {};
const sourceData = stepResults[from.step] ?? {};

const listItems = Array.isArray(sourceData)
  ? sourceData.flatMap(item => Array.isArray(item?.[from.list]) ? item[from.list] : [])
  : (Array.isArray(sourceData[from.list]) ? sourceData[from.list] : []);

console.log("listItems:", listItems);

const urlField = from.urlField; // Empty string
console.log("urlField:", urlField);

const urls = urlField ? listItems.map(item => item[urlField]) : listItems;
console.log("urls:", urls);

const validUrls = urls.filter(u => u && typeof u === 'string');
console.log("validUrls:", validUrls);

const limit = 2;
const targets = limit > 0 ? validUrls.slice(0, limit) : validUrls;

console.log("targets length:", targets.length);
