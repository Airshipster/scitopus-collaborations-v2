import { authorComponents, IS_NEON } from "./state.js";

import { curveDistance } from "./geometry.js";

const PALETTE = [ "#b0c8ee", "#c6b0eb", "#e0c38d", "#98d2bc", "#bcd292", "#86bdd7", "#d3a8b3", "#b5c1d0", "#adb8e8", "#d5beab", "#96ccc6", "#d0b1df", "#c9cc8c", "#b0d7a6", "#e1b9a1", "#8190a1" ];

export const NEON_PALETTE = [ "#e4ff00", "#ff694c", "#be90ff", "#70e59e", "#ffcd66", "#f481c5", "#72ddeb", "#64d4e8", "#6aaeff", "#ff4b59", "#ffb2d1", "#73bdff", "#a5ee83", "#fbba64", "#d4b2ff", "#9dcfd0" ];

export function categoryColor(category, categories) {
    const i = categories.indexOf(category), palette = IS_NEON ? NEON_PALETTE : PALETTE;
    return palette[(i < 0 ? 15 : i) % palette.length];
}

export function layoutSignature(network, state) {
    return state.mode + ":" + state.selected + ":" + network.nodes.map(n => n.id).join("|") + ":" + network.links.map(e => e.id).join("|") + (state.mode === "directions" ? ":" + network.nodes.map(n => n.out + ":" + n.in).join("|") : "");
}

const esc = v => String(v || "").replace(/[&<>"']/g, c => ({
    "&": "&amp;",
    "<": "&lt;",
    ">": "&gt;",
    '"': "&quot;",
    "'": "&#39;"
}[c]));

const distanceSegment = (px, py, ax, ay, bx, by) => {
    const dx = bx - ax, dy = by - ay;
    const t = Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / (dx * dx + dy * dy || 1)));
    return Math.hypot(px - ax - t * dx, py - ay - t * dy);
};

export class Graph {
    constructor(canvas, data, onPick) {
        this.canvas = canvas;
        this.ctx = canvas.getContext("2d");
        this.data = data;
        this.onPick = onPick;
        this.positions = new Map;
        this.targets = new Map;
        this.previous = new Map;
        this.transform = d3.zoomIdentity;
        this.frame = 0;
        this.signature = "";
        this.worker = null;
        this.request = 0;
        this.cache = new Map;
        this.hover = null;
        this.groups = [];
        this.screenNodes = [];
        this.screenLinks = [];
        this.hidden = false;
        this.zoom = d3.zoom().scaleExtent([ .035, 6 ]).on("zoom", event => {
            this.transform = event.transform;
            this.invalidate();
        });
        d3.select(canvas).call(this.zoom).on("dblclick.zoom", null);
        canvas.addEventListener("pointerdown", e => {
            this.down = {
                x: e.clientX,
                y: e.clientY
            };
        });
        canvas.addEventListener("pointermove", e => this.pointer(e));
        canvas.addEventListener("pointerleave", () => {
            this.hover = null;
            document.querySelector("#tooltip").hidden = true;
            this.invalidate();
        });
        canvas.addEventListener("click", e => {
            if (this.consumeIntro?.()) return;
            if (this.down && Math.hypot(e.clientX - this.down.x, e.clientY - this.down.y) > 8) return;
            const rect = canvas.getBoundingClientRect();
            const hit = this.hit(e.clientX - rect.left, e.clientY - rect.top);
            if (hit) this.onPick(hit); else this.onPick(null);
        });
        canvas.addEventListener("keydown", e => {
            if (e.key === "+" || e.key === "=") {
                this.zoomBy(1.3);
                e.preventDefault();
            }
            if (e.key === "-") {
                this.zoomBy(1 / 1.3);
                e.preventDefault();
            }
            if (e.key === "0") {
                this.fit();
                e.preventDefault();
            }
        });
        new ResizeObserver(() => this.resize()).observe(canvas.parentElement);
        document.addEventListener("visibilitychange", () => {
            this.hidden = document.hidden;
            if (!this.hidden) this.invalidate(); else if (this.frame) {
                cancelAnimationFrame(this.frame);
                this.frame = 0;
            }
        });
        this.resize();
    }
    radius(node) {
        return Math.min(14, 3.5 + Math.sqrt(node.degree || 0) * 1.6);
    }
    resize() {
        const box = this.canvas.parentElement.getBoundingClientRect();
        this.width = Math.max(1, box.width);
        this.height = Math.max(1, box.height);
        this.dpr = Math.min(devicePixelRatio || 1, 2);
        this.canvas.width = Math.round(this.width * this.dpr);
        this.canvas.height = Math.round(this.height * this.dpr);
        if (!this.positions.size) this.transform = d3.zoomIdentity.translate(this.width / 2, this.height / 2);
        if (this.network?.nodes.length) this.fit(false);
        this.invalidate();
    }
    setGraph(network, state) {
        this.network = network;
        this.state = state;
        this.selected = state.selected;
        this.relation = state.relation;
        this.readTheme();
        const signature = layoutSignature(network, state);
        if (signature === this.signature) {
            this.invalidate();
            return;
        }
        this.signature = signature;
        this.request++;
        if (this.worker) {
            this.worker.terminate();
            this.worker = null;
        }
        this.groupLabels = [];
        const selected = network.byId.get(state.selected);
        let positions;
        if (state.mode === "orbit" && selected) positions = this.orbit(selected); else if (state.mode === "categories") positions = this.categories(); else if (state.mode === "directions") positions = this.directions(); else if (state.mode === "authors") positions = this.authors(); else if (state.mode === "timeline") positions = this.timeline();
        if (positions) {
            this.moveTo(positions);
            this.fit();
            document.querySelector("#layout-progress").hidden = true;
            return;
        }
        const cacheKey = network.nodes.map(n => n.id).join("|") + network.links.map(e => e.id).join("|");
        if (this.cache.has(cacheKey)) {
            this.moveTo(this.cache.get(cacheKey));
            this.fit();
            document.querySelector("#layout-progress").hidden = true;
            return;
        }
        if (!network.nodes.length) {
            this.moveTo(new Map);
            document.querySelector("#layout-progress").hidden = true;
            return;
        }
        const initial = new Map(network.nodes.map((n, i) => [ n.id, this.positions.get(n.id) || [ Math.cos(i * 2.399963) * Math.sqrt(i + 1) * 18, Math.sin(i * 2.399963) * Math.sqrt(i + 1) * 18 ] ]));
        this.moveTo(initial, 250);
        this.fit(false);
        document.querySelector("#layout-progress").hidden = false;
        this.worker = new Worker(this.workerPath || "/layout-worker.js");
        const request = this.request;
        this.worker.onmessage = event => {
            if (event.data.request !== this.request) return;
            const next = new Map(event.data.positions.map(([id, x, y]) => [ id, [ x, y ] ]));
            this.moveTo(next, event.data.done ? 750 : 300);
            if (!event.data.done && this.fitDuringWarmup) this.fit(false);
            if (event.data.done) {
                if (this.cache.size >= 5) this.cache.delete(this.cache.keys().next().value);
                this.cache.set(cacheKey, next);
                this.fit();
                document.querySelector("#layout-progress").hidden = true;
                this.worker.terminate();
                this.worker = null;
            }
        };
        this.worker.onerror = () => {
            document.querySelector("#layout-progress").hidden = true;
            this.worker?.terminate();
            this.worker = null;
        };
        this.worker.postMessage({
            request: request,
            nodes: network.nodes.map(n => ({
                id: n.id,
                x: initial.get(n.id)[0],
                y: initial.get(n.id)[1],
                r: this.radius(n)
            })),
            links: network.links.map(e => ({
                id: e.id,
                a: e.a,
                b: e.b,
                kind: e.kind
            }))
        });
    }
    moveTo(next, duration = 850) {
        this.interpolate(performance.now());
        this.previous = new Map(this.positions);
        this.targets = new Map(next);
        this.started = performance.now();
        this.duration = matchMedia("(prefers-reduced-motion: reduce)").matches ? 0 : duration;
        for (const [id, p] of next) if (!this.previous.has(id)) this.previous.set(id, [ p[0] * .05, p[1] * .05 ]);
        this.invalidate();
    }
    interpolate(time) {
        const t = this.duration ? Math.min(1, (time - this.started) / this.duration) : 1;
        const k = d3.easeCubicInOut(Math.max(0, t || 0));
        this.positions = new Map([ ...this.targets ].map(([id, p]) => {
            const old = this.previous.get(id) || p;
            return [ id, [ old[0] + (p[0] - old[0]) * k, old[1] + (p[1] - old[1]) * k ] ];
        }));
        return t < 1;
    }
    orbit(selected) {
        const neighbors = new Set;
        for (const e of this.network.links) {
            if (e.a === selected.id) neighbors.add(e.b);
            if (e.b === selected.id) neighbors.add(e.a);
        }
        this.focusIds = new Set([ selected.id, ...neighbors ]);
        const near = this.network.nodes.filter(n => neighbors.has(n.id)).sort((a, b) => b.degree - a.degree || a.name.localeCompare(b.name, "ru"));
        const result = new Map([ [ selected.id, [ 0, 0 ] ] ]);
        const ringSize = 18;
        const radius = Math.max(200, Math.min(420, near.length * 8));
        near.forEach((n, i) => {
            const ring = Math.floor(i / ringSize), start = ring * ringSize, len = Math.min(ringSize, near.length - start);
            const angle = -Math.PI / 2 + (i - start) * Math.PI * 2 / len;
            const r = radius + ring * 125;
            result.set(n.id, [ Math.cos(angle) * r, Math.sin(angle) * r ]);
        });
        const outer = radius + Math.ceil(near.length / ringSize) * 125 + 260;
        this.network.nodes.filter(n => !result.has(n.id)).forEach((n, i, all) => {
            const a = i / Math.max(1, all.length) * Math.PI * 2;
            result.set(n.id, [ Math.cos(a) * (outer + Math.sqrt(i) * 8), Math.sin(a) * (outer + Math.sqrt(i) * 8) ]);
        });
        return result;
    }
    categories() {
        this.focusIds = null;
        const groups = d3.groups(this.network.nodes, n => n.listed ? n.category : "Внешние каналы").sort((a, b) => b[1].length - a[1].length);
        const result = new Map;
        const outer = Math.max(280, groups.length * 52);
        groups.forEach(([name, nodes], i) => {
            const angle = -Math.PI / 2 + i / Math.max(1, groups.length) * Math.PI * 2;
            const x = Math.cos(angle) * outer, y = Math.sin(angle) * outer;
            nodes.sort((a, b) => b.degree - a.degree).forEach((n, j) => {
                const a = j * 2.399963, r = Math.sqrt(j) * 22;
                result.set(n.id, [ x + Math.cos(a) * r, y + Math.sin(a) * r ]);
            });
            this.groupLabels.push({
                name: name,
                count: nodes.length,
                x: x,
                y: y - Math.sqrt(nodes.length) * 22 - 25
            });
        });
        return result;
    }
    directions() {
        this.focusIds = null;
        const result = new Map;
        const groups = [ [], [], [] ];
        for (const n of this.network.nodes) {
            const i = n.out > n.in * 1.5 ? 0 : n.in > n.out * 1.5 ? 2 : 1;
            groups[i].push(n);
        }
        const names = [ "ЧАЩЕ УПОМИНАЮТ", "БАЛАНС УПОМИНАНИЙ", "ЧАЩЕ УПОМИНАЮТСЯ" ];
        groups.forEach((nodes, i) => {
            const x = (i - 1) * 340;
            nodes.sort((a, b) => b.mentions - a.mentions).forEach((n, j) => {
                const column = Math.floor(j / 24), row = j % 24;
                result.set(n.id, [ x + (column % 2 ? 1 : -1) * Math.ceil(column / 2) * 34, (row - Math.min(24, nodes.length) / 2) * 33 ]);
            });
            this.groupLabels.push({
                name: names[i],
                count: nodes.length,
                x: x,
                y: -Math.min(24, nodes.length) / 2 * 33 - 40
            });
        });
        return result;
    }
    authors() {
        this.focusIds = null;
        const ids = new Set(this.network.nodes.map(n => n.id));
        const groups = authorComponents(this.data.groups, ids).sort((a, b) => b.length - a.length);
        const result = new Map;
        const columns = Math.max(1, Math.ceil(Math.sqrt(groups.length)));
        groups.forEach((members, i) => {
            const x = (i % columns - (columns - 1) / 2) * 250, y = (Math.floor(i / columns) - (Math.ceil(groups.length / columns) - 1) / 2) * 200;
            const r = members.length <= 2 ? 38 : 35 + members.length * 5;
            members.forEach((id, j) => {
                const a = j / members.length * Math.PI * 2 - Math.PI / 2;
                result.set(id, [ x + Math.cos(a) * r, y + Math.sin(a) * r ]);
            });
            const names = members.map(id => this.network.byId.get(id)?.name || "");
            this.groupLabels.push({
                name: names[0],
                count: members.length,
                x: x,
                y: y - r - 25
            });
        });
        return result;
    }
    timeline() {
        this.focusIds = null;
        const result = new Map;
        const all = this.data.nodes.filter(n => n.listed).sort((a, b) => a.id.localeCompare(b.id));
        const index = new Map(all.map((n, i) => [ n.id, i ]));
        this.network.nodes.forEach((n, i) => {
            const k = index.get(n.id) ?? all.length + i, a = k * 2.399963, r = Math.sqrt(k + 1) * 24;
            result.set(n.id, [ Math.cos(a) * r, Math.sin(a) * r ]);
        });
        return result;
    }
    readTheme() {
        const style = getComputedStyle(document.documentElement);
        this.colors = {
            bg: style.getPropertyValue("--canvas").trim(),
            fg: style.getPropertyValue("--fg").trim(),
            muted: style.getPropertyValue("--muted").trim(),
            line: style.getPropertyValue("--line").trim(),
            external: style.getPropertyValue("--external").trim(),
            blue: style.getPropertyValue("--accent-light").trim(),
            author: style.getPropertyValue("--mint").trim(),
            warning: style.getPropertyValue("--warning").trim()
        };
        this.dark = document.documentElement.dataset.theme === "dark";
    }
    fit(animate = true) {
        const all = [ ...this.targets ].filter(([id]) => this.state?.mode !== "orbit" || !this.focusIds || this.focusIds.has(id)).map(([, p]) => p);
        if (!all.length) return;
        const xs = all.map(p => p[0]), ys = all.map(p => p[1]);
        const minX = d3.min(xs) - 55, maxX = d3.max(xs) + 55, minY = d3.min(ys) - 55, maxY = d3.max(ys) + 55;
        const padding = this.state?.mode === "orbit" ? 140 : 65;
        const scale = Math.max(.035, Math.min(1.5, (this.width - padding) / (maxX - minX), (this.height - padding) / (maxY - minY)));
        const transform = d3.zoomIdentity.translate(this.width / 2, this.height / 2).scale(scale).translate(-(minX + maxX) / 2, -(minY + maxY) / 2);
        const selection = d3.select(this.canvas);
        selection.interrupt();
        if (animate && !matchMedia("(prefers-reduced-motion: reduce)").matches) selection.transition().duration(600).call(this.zoom.transform, transform); else selection.call(this.zoom.transform, transform);
    }
    zoomBy(factor) {
        d3.select(this.canvas).transition().duration(200).call(this.zoom.scaleBy, factor);
    }
    invalidate() {
        if (!this.frame && !this.hidden) this.frame = requestAnimationFrame(t => this.draw(t));
    }
    draw(time) {
        this.frame = 0;
        if (!this.network || this.hidden) return;
        const moving = this.interpolate(time);
        const ctx = this.ctx;
        ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
        ctx.clearRect(0, 0, this.width, this.height);
        ctx.fillStyle = this.colors.bg;
        ctx.fillRect(0, 0, this.width, this.height);
        const scale = this.transform.k;
        const positions = new Map([ ...this.positions ].map(([id, p]) => [ id, [ this.transform.applyX(p[0]), this.transform.applyY(p[1]) ] ]));
        const focus = this.hover?.kind === "node" ? this.hover.id : this.selected;
        const focusRelations = new Set(this.network.links.filter(e => e.a === focus || e.b === focus).map(e => e.id));
        const activeNodes = new Set([ focus ]);
        this.network.links.forEach(e => {
            if (e.a === focus || e.b === focus) {
                activeNodes.add(e.a);
                activeNodes.add(e.b);
            }
        });
        const selectedRelation = this.network.links.find(e => e.id === this.relation || e.id === this.hover?.id);
        if (selectedRelation) {
            activeNodes.add(selectedRelation.a);
            activeNodes.add(selectedRelation.b);
        }
        this.screenLinks = [];
        let animated = false;
        for (const edge of this.network.links) {
            const a = positions.get(edge.a), b = positions.get(edge.b);
            if (!a || !b) continue;
            const active = focusRelations.has(edge.id) || edge.id === this.relation || edge.id === this.hover?.id;
            const opacity = focus || selectedRelation ? active ? .8 : .035 : this.dark ? .18 : .15;
            const dx = b[0] - a[0], dy = b[1] - a[1], length = Math.hypot(dx, dy) || 1;
            const bend = edge.kind === "author" ? 0 : Math.min(20, length * .06);
            const cx = (a[0] + b[0]) / 2 - dy / length * bend, cy = (a[1] + b[1]) / 2 + dx / length * bend;
            const mid = [ .25 * a[0] + .5 * cx + .25 * b[0], .25 * a[1] + .5 * cy + .25 * b[1] ];
            ctx.globalAlpha = opacity;
            ctx.strokeStyle = edge.kind === "author" ? this.colors.author : active ? this.colors.blue : this.dark ? "#7993ab" : "#738b9f";
            ctx.lineWidth = active ? 1.25 : edge.kind === "author" ? .9 : .65;
            ctx.setLineDash(edge.types?.title === edge.count || edge.unavailable === edge.count ? [ 3, 4 ] : []);
            ctx.beginPath();
            ctx.moveTo(a[0], a[1]);
            ctx.quadraticCurveTo(cx, cy, b[0], b[1]);
            ctx.stroke();
            ctx.setLineDash([]);
            this.screenLinks.push({
                edge: edge,
                a: a,
                b: b,
                mid: mid,
                curve: [ a, [ cx, cy ], b ]
            });
            if (edge.kind !== "author" && (active || this.state.counts && this.network.relations.length < 600)) {
                ctx.globalAlpha = active ? .95 : .65;
                ctx.font = "11px Consolas,monospace";
                const text = String(edge.count), w = ctx.measureText(text).width + 8;
                ctx.fillStyle = this.colors.bg;
                ctx.fillRect(mid[0] - w / 2, mid[1] - 8, w, 16);
                ctx.fillStyle = active ? this.colors.blue : this.colors.muted;
                ctx.textAlign = "center";
                ctx.fillText(text, mid[0], mid[1] + 4);
            }
            if (edge.kind !== "author" && this.state.motion && !matchMedia("(prefers-reduced-motion: reduce)").matches && (active || !focus && this.network.relations.length < 650 && edge.count >= 6)) {
                animated = true;
                for (const d of edge.directions) {
                    const progress = (time / 3300 + this.hash(edge.id) % 97 / 97) % 1;
                    const t = d.from === edge.a ? progress : 1 - progress, inv = 1 - t;
                    const x = inv * inv * a[0] + 2 * inv * t * cx + t * t * b[0], y = inv * inv * a[1] + 2 * inv * t * cy + t * t * b[1];
                    ctx.globalAlpha = active ? .9 : .5;
                    ctx.fillStyle = this.colors.blue;
                    ctx.beginPath();
                    ctx.arc(x, y, active ? 2 : 1.3, 0, Math.PI * 2);
                    ctx.fill();
                }
            }
            if (active && edge.kind !== "author") for (const d of edge.directions) {
                const dest = d.to === edge.b ? b : a, other = d.to === edge.b ? a : b;
                const angle = Math.atan2(dest[1] - other[1], dest[0] - other[0]);
                const node = this.network.byId.get(d.to);
                const r = this.radius(node || {}) * Math.min(1.25, Math.sqrt(scale)) + 6;
                const x = dest[0] - Math.cos(angle) * r, y = dest[1] - Math.sin(angle) * r;
                ctx.globalAlpha = .8;
                ctx.fillStyle = this.colors.blue;
                ctx.beginPath();
                ctx.moveTo(x, y);
                ctx.lineTo(x - Math.cos(angle - .5) * 5, y - Math.sin(angle - .5) * 5);
                ctx.lineTo(x - Math.cos(angle + .5) * 5, y - Math.sin(angle + .5) * 5);
                ctx.fill();
            }
        }
        ctx.globalAlpha = 1;
        this.screenNodes = [];
        const ordered = [ ...this.network.nodes ].sort((a, b) => Number(a.id === focus) - Number(b.id === focus));
        const labelCandidates = [];
        let avatarCount = 0;
        for (const node of ordered) {
            const p = positions.get(node.id);
            if (!p) continue;
            const r = Math.max(2, this.radius(node) * Math.min(1.7, Math.sqrt(scale)));
            const active = activeNodes.has(node.id), focused = node.id === focus;
            const alpha = (focus || selectedRelation) && !active ? .2 : 1;
            if (p[0] < -50 || p[0] > this.width + 50 || p[1] < -50 || p[1] > this.height + 50) continue;
            this.screenNodes.push({
                node: node,
                x: p[0],
                y: p[1],
                r: r
            });
            ctx.globalAlpha = alpha;
            const color = node.listed ? categoryColor(node.category, this.data.categories) : this.colors.external;
            if (node.listed && (node.partner || focused)) {
                ctx.fillStyle = this.dark ? "#229ed911" : "#229ed90a";
                ctx.beginPath();
                ctx.arc(p[0], p[1], r * 2.7, 0, Math.PI * 2);
                ctx.fill();
            }
            const image = this.state.avatars && r >= 4 ? this.avatarStore?.image(node.id) : null;
            if (image) avatarCount++;
            if (image) {
                ctx.save();
                ctx.beginPath();
                ctx.arc(p[0], p[1], r * 1.4, 0, Math.PI * 2);
                ctx.clip();
                ctx.drawImage(image, p[0] - r * 1.4, p[1] - r * 1.4, r * 2.8, r * 2.8);
                ctx.restore();
            } else {
                ctx.fillStyle = color;
                ctx.beginPath();
                ctx.arc(p[0], p[1], r, 0, Math.PI * 2);
                ctx.fill();
            }
            ctx.strokeStyle = focused ? this.colors.fg : node.listed ? this.colors.blue : this.colors.external;
            ctx.lineWidth = focused ? 1.8 : .8;
            ctx.beginPath();
            ctx.arc(p[0], p[1], r + (focused ? 3 : 1.4), 0, Math.PI * 2);
            ctx.stroke();
            const label = focused || this.state.mode === "orbit" && active || this.state.mode === "authors" || this.state.labels && (this.network.nodes.length < 500 || scale > .7);
            if (label) labelCandidates.push({
                node: node,
                p: p,
                r: r,
                active: active,
                focused: focused,
                alpha: alpha
            });
        }
        const labelBoxes = [];
        labelCandidates.sort((a, b) => Number(b.focused) - Number(a.focused) || Number(b.active) - Number(a.active) || b.node.degree - a.node.degree);
        for (const {node: node, p: p, r: r, focused: focused, alpha: alpha} of labelCandidates) {
            if (labelBoxes.length >= 250) break;
            ctx.font = (focused ? "500 15px" : "13px") + " NeoSans,Arial,sans-serif";
            const name = node.name.length > 38 ? node.name.slice(0, 36) + "…" : node.name, w = ctx.measureText(name).width;
            let right = p[0] < this.width * .48, x = p[0] + (right ? -r - 9 : r + 9);
            if (right && x - w < 5 || !right && x + w > this.width - 5) {
                right = !right;
                x = p[0] + (right ? -r - 9 : r + 9);
            }
            const box = {
                left: right ? x - w : x,
                right: right ? x : x + w,
                top: p[1] - 10,
                bottom: p[1] + 9
            };
            if (!focused && (box.left < 4 || box.right > this.width - 4 || box.top < 4 || box.bottom > this.height - 4 || labelBoxes.some(b => box.left < b.right + 3 && box.right > b.left - 3 && box.top < b.bottom + 2 && box.bottom > b.top - 2))) continue;
            labelBoxes.push(box);
            ctx.globalAlpha = focused ? 1 : alpha * .85;
            ctx.textAlign = right ? "right" : "left";
            ctx.strokeStyle = this.colors.bg;
            ctx.lineWidth = 3;
            ctx.strokeText(name, x, p[1] + 3);
            ctx.fillStyle = this.colors.fg;
            ctx.fillText(name, x, p[1] + 3);
        }
        ctx.globalAlpha = .75;
        ctx.font = "11px Consolas,monospace";
        ctx.textAlign = "center";
        ctx.fillStyle = this.colors.muted;
        if (this.state.mode !== "authors") for (const group of this.groupLabels) {
            const x = this.transform.applyX(group.x), y = this.transform.applyY(group.y);
            ctx.fillText(group.name.slice(0, 30) + " · " + group.count, x, y);
        }
        ctx.globalAlpha = 1;
        this.canvas.dataset.avatarsRendered = String(avatarCount);
        if (moving || animated) {
            this.frame = requestAnimationFrame(t => {
                if (!this.lastDraw || t - this.lastDraw > 32) {
                    this.lastDraw = t;
                    this.draw(t);
                } else {
                    this.frame = 0;
                    this.invalidate();
                }
            });
        }
    }
    hash(text) {
        let h = 0;
        for (let i = 0; i < text.length; i++) h = (h << 5) - h + text.charCodeAt(i) | 0;
        return h >>> 0;
    }
    hit(x, y) {
        let best = null, distance = 20;
        for (const item of this.screenNodes) {
            const d = Math.hypot(x - item.x, y - item.y);
            if (d < Math.max(8, item.r + 4) && d < distance) {
                best = {
                    kind: "node",
                    id: item.node.id,
                    node: item.node
                };
                distance = d;
            }
        }
        if (best) return best;
        let nearest = null, edgeDistance = 5;
        for (const item of this.screenLinks) {
            const d = item.curve ? curveDistance(item.curve, x, y) : Math.min(distanceSegment(x, y, ...item.a, ...item.mid), distanceSegment(x, y, ...item.mid, ...item.b));
            if (d < edgeDistance) {
                nearest = {
                    kind: "relation",
                    id: item.edge.id,
                    edge: item.edge
                };
                edgeDistance = d;
            }
        }
        if (nearest) return nearest;
        return null;
    }
    pointer(event) {
        const rect = this.canvas.getBoundingClientRect();
        const x = event.clientX - rect.left, y = event.clientY - rect.top;
        const hit = this.hit(x, y);
        const tooltip = document.querySelector("#tooltip");
        if (!hit) {
            tooltip.hidden = true;
            if (this.hover) {
                this.hover = null;
                this.invalidate();
            }
            return;
        }
        if (hit.id !== this.hover?.id) {
            this.hover = hit;
            this.invalidate();
        }
        if (hit.kind === "node") {
            const n = hit.node;
            tooltip.innerHTML = esc(n.name) + "<small>" + esc(n.partner ? "Партнёр SciTopus" : n.listed ? "В каталоге SciTopus" : "Внешний канал") + " · " + n.degree + " связей</small>";
        } else {
            const e = hit.edge;
            const a = this.network.byId.get(e.a), b = this.network.byId.get(e.b);
            tooltip.innerHTML = esc(a?.name) + " " + (e.kind === "author" ? "—" : e.directions?.length === 2 ? "↔" : e.directions?.[0]?.from === e.a ? "→" : "←") + " " + esc(b?.name) + "<small>" + (e.kind === "author" ? "Один автор / проект" : e.count + " упоминаний · " + e.videoCount + " видео") + "</small>";
        }
        tooltip.hidden = false;
        tooltip.style.left = Math.min(this.width - 285, Math.max(8, x + 15)) + "px";
        tooltip.style.top = Math.min(this.height - 75, Math.max(8, y + 14)) + "px";
    }
}