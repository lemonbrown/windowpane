const http = require('http');

const data = JSON.stringify({
  pipeline: {
    steps: [
      {
        id: "step_start",
        type: "page",
        label: "Step 1",
        url: "https://tcbscansonepiecechapter.com/one-piece-chapter-1178/",
        fields: {
          "pages": {
            selector: ".entry-content img",
            type: "list",
            fields: {},
            extract: "attr",
            attribute: "src"
          }
        }
      },
      {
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
      }
    ]
  },
  options: { limit: 2, concurrency: 1 }
});

const req = http.request('http://localhost:3001/api/run-pipeline', {
  method: 'POST',
  headers: {
    'Content-Type': 'application/json',
    'Content-Length': Buffer.byteLength(data)
  }
}, (res) => {
  res.on('data', (chunk) => process.stdout.write(chunk));
});

req.on('error', (e) => console.error(e));
req.write(data);
req.end();
