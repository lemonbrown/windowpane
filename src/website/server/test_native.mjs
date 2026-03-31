import * as cheerio from 'cheerio';

// MOCK FETCH
async function fetchPage(url) {
  return "<html><body><img src='https://tcbscansonepiecechapter.com/1.png' /></body></html>";
}

// THE EXACT EXTRACT FUNCTION FROM index.js
function extractFromCheerio($, blueprint) {
  const result = {}
  for (const [fieldName, def] of Object.entries(blueprint || {})) {
    if (def.type === 'list') {
      const items = []
      $(def.selector).each((_, el) => {
        if (!def.fields || Object.keys(def.fields).length === 0) {
          if (def.extract === 'attr') items.push($(el).attr(def.attribute) || null)
          else if (def.extract === 'html') items.push($(el).html()?.trim() || null)
          else items.push($(el).text()?.trim() || null)
        } else {
          const item = {}
          for (const [subName, subDef] of Object.entries(def.fields)) {
            const subEl = subDef.selector ? $(el).find(subDef.selector) : $(el)
            if (subDef.extract === 'attr') item[subName] = subEl.attr(subDef.attribute) || null
            else if (subDef.extract === 'html') item[subName] = subEl.html()?.trim() || null
            else item[subName] = subEl.text()?.trim() || null
          }
          items.push(item)
        }
      })
      result[fieldName] = items
    } else {
      const el = $(def.selector).first()
      if (def.extract === 'attr') result[fieldName] = el.attr(def.attribute) || null
      else if (def.extract === 'html') result[fieldName] = el.html()?.trim() || null
      else result[fieldName] = el.text()?.trim() || null
    }
  }
  return result
}

// MOCK ENDPOINT
async function runPipeline() {
  const pipeline = {
    steps: [
      {
        id: "step_start",
        type: "page",
        label: "Step 1",
        url: "https://test.com/",
        fields: {
          "pages": { selector: "img", type: "list", fields: {}, extract: "attr", attribute: "src" }
        }
      },
      {
        id: "step_follow",
        type: "follow",
        label: "pages flow",
        from: { step: "step_start", list: "pages", urlField: "" },
        sampleUrl: "",
        fields: {}
      }
    ]
  };
  const options = { limit: 2, concurrency: 1 };
  
  const stepResults = {};
  let aborted = false;
  
  function send(event, data) {
    console.log(`[EVENT] ${event}:`, JSON.stringify(data));
  }

  for (const step of pipeline.steps) {
    if (aborted) break;

    if (step.type === 'page') {
      send('step-start', { stepId: step.id });
      const html = await fetchPage(step.url);
      const $ = cheerio.load(html);
      const result = extractFromCheerio($, step.fields || {});
      stepResults[step.id] = result;
      send('step-done', { stepId: step.id, result });
    } else if (step.type === 'follow') {
      console.log("-> ENTERED FOLLOW STEP!");
      const from = step.from || {};
      const sourceData = stepResults[from.step] ?? {};
      const listItems = Array.isArray(sourceData)
        ? sourceData.flatMap(item => Array.isArray(item?.[from.list]) ? item[from.list] : [])
        : (Array.isArray(sourceData[from.list]) ? sourceData[from.list] : []);
        
      const urlField = from.urlField;
      const urls = urlField ? listItems.map(item => item[urlField]) : listItems;
      const validUrls = urls.filter(u => u && typeof u === 'string');
      const targets = options.limit > 0 ? validUrls.slice(0, options.limit) : validUrls;

      send('follow-start', { stepId: step.id, total: targets.length });

      if (targets.length === 0) {
        send('follow-done', { stepId: step.id, completed: 0, errors: 0 });
        stepResults[step.id] = [];
        continue;
      }

      const itemResults = new Array(targets.length).fill(null);
      let completed = 0;
      let errors = 0;
      const queue = targets.map((url, index) => ({ url, index }));

      const worker = async () => {
        while (queue.length > 0 && !aborted) {
          const task = queue.shift();
          if (!task) break;
          const { url, index } = task;
          send('follow-item-start', { stepId: step.id, index, url });
          const html = await fetchPage(url);
          const $ = cheerio.load(html);
          const result = extractFromCheerio($, step.fields || {});
          itemResults[index] = { url, ...result };
          completed++;
          send('follow-item-done', { stepId: step.id, index, url, result, completed, total: targets.length });
        }
      };

      await Promise.all(Array.from({ length: Math.min(options.concurrency, targets.length) }, () => worker()));
      stepResults[step.id] = itemResults.filter(Boolean);
      send('follow-done', { stepId: step.id, completed, errors });
    }
  }

  send('done', { stepResults });
}

runPipeline().catch(console.error);
