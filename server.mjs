import http from "node:http";

import fs from "node:fs";

import path from "node:path";

import { fileURLToPath } from "node:url";

const root = path.dirname(fileURLToPath(import.meta.url));

const dist = path.join(root, "dist");

const port = Number(process.env.PORT || 4173);

const categories = [ "Физика", "Биология", "История" ];

const nodes = Array.from({
    length: 12
}, (_, i) => ({
    id: "demo-channel-" + String(i + 1).padStart(2, "0"),
    name: "Пример " + (i + 1),
    listed: true,
    historicalListed: true,
    partner: false,
    category: categories[i % categories.length],
    active: true,
    lastActiveAt: "2026-01-01",
    avatar: "",
    handle: "",
    subscribers: null,
    sourceVideoCount: 0
}));

const relations = nodes.map((node, i) => {
    const next = nodes[(i + 1) % nodes.length], endpoints = [ node.id, next.id ].sort(), id = "demo-relation-" + i;
    return {
        id: id,
        a: endpoints[0],
        b: endpoints[1],
        count: 1,
        videoCount: 1,
        types: {
            video: 1
        },
        signals: 0,
        unavailable: 0,
        directions: [ {
            from: node.id,
            to: next.id,
            count: 1
        } ],
        observations: [ [ "2026-01-01", "video", 0, Number(node.id === endpoints[1]), "demo-video-" + i, 0 ] ],
        firstDate: "2026-01-01",
        lastDate: "2026-01-01",
        sameAuthor: false
    };
});

const graph = {
    nodes: nodes,
    relations: relations,
    groups: [],
    categories: categories,
    meta: {
        channels: nodes.length,
        listedChannels: nodes.length,
        partnerChannels: 0,
        relations: relations.length,
        mentions: relations.length,
        firstDate: "2026-01-01",
        lastDate: "2026-01-01",
        catalogRetrievedAt: "2026-01-01",
        kindNames: {
            video: "Пример"
        }
    }
};

const mime = {
    ".html": "text/html; charset=utf-8",
    ".js": "text/javascript; charset=utf-8",
    ".css": "text/css; charset=utf-8",
    ".webp": "image/webp",
    ".png": "image/png",
    ".svg": "image/svg+xml"
};

function json(response, data) {
    response.writeHead(200, {
        "Content-Type": "application/json; charset=utf-8",
        "Cache-Control": "no-store"
    });
    response.end(JSON.stringify(data));
}

function send(response, file) {
    fs.readFile(file, (error, data) => {
        if (error) {
            response.writeHead(404);
            response.end("Not found");
            return;
        }
        response.writeHead(200, {
            "Content-Type": mime[path.extname(file)] || "application/octet-stream"
        });
        response.end(data);
    });
}

http.createServer((request, response) => {
    const url = new URL(request.url || "/", "https://example.invalid");
    if (url.pathname === "/api/graph") return json(response, graph);
    if (url.pathname === "/api/evidence") return json(response, {
        relation: url.searchParams.get("relation") || "",
        total: 0,
        uniqueVideos: 0,
        items: [],
        nextOffset: null
    });
    if (url.pathname === "/api/avatars") return json(response, {
        entries: {}
    });
    if (url.pathname === "/vendor/d3.min.js") return send(response, path.join(root, "node_modules/d3/dist/d3.min.js"));
    const relative = url.pathname === "/" ? "/v2/index.html" : url.pathname;
    const file = path.resolve(dist, "." + relative);
    if (!file.startsWith(dist + path.sep) || relative.split("/").some(part => part.startsWith("."))) {
        response.writeHead(404);
        response.end("Not found");
        return;
    }
    send(response, file);
}).listen(port);