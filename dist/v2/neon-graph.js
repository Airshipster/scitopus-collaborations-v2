import { Graph, categoryColor } from "../graph.js";

import { routeId, relationCurve, quadraticPoint, curveArrow } from "../geometry.js";

import { IntroSequence } from "./intro.js";

const LINK_COLORS = {
    video: "#ef694d",
    channel: "#f1c94d",
    "handle-link": "#67b9f2",
    handle: "#b088ed",
    title: "#ed7fbd",
    author: "#73dfa0"
};

const dominant = edge => edge.kind === "author" ? "author" : Object.keys(edge.types || {}).sort((a, b) => edge.types[b] - edge.types[a])[0] || "channel";

const introPanels = ".topbar,.rail,.details,.stage-top,.modes,.map-controls,.stage-bottom";

export class NeonGraph extends Graph {
    constructor(canvas, data, onPick) {
        super(canvas, data, onPick);
        this.workerPath = "/v2/layout-worker.js";
        this.fitDuringWarmup = true;
        this.rotation = 0;
        this.lastFrame = 0;
        this.touchPause = 0;
        this.intro = new IntroSequence;
        const zoomFilter = this.zoom.filter();
        this.zoom.filter(event => !this.intro.active && zoomFilter(event));
        canvas.addEventListener("pointerdown", () => {
            this.touchPause = performance.now() + 1e4;
        });
        document.querySelector("#intro-skip").addEventListener("click", () => this.finishIntro());
        document.querySelector("#intro-replay").addEventListener("click", () => this.startIntro());
        document.addEventListener("keydown", event => {
            if (this.intro.active && [ "Escape", "Enter", " " ].includes(event.key)) {
                event.preventDefault();
                event.stopImmediatePropagation();
                this.finishIntro();
            }
        }, true);
        document.addEventListener("visibilitychange", () => {
            if (document.hidden) this.intro.pause(performance.now()); else {
                this.intro.resume(performance.now());
                this.lastFrame = 0;
            }
        });
        this.motionPreference = matchMedia("(prefers-reduced-motion: reduce)");
        this.motionPreference.addEventListener("change", () => {
            if (this.motionPreference.matches) this.finishIntro();
            this.invalidate();
        });
    }
    startIntro() {
        if (this.state.tab !== "map" || !this.network?.nodes.length || !this.state.motion || this.motionPreference.matches) {
            document.body.dataset.intro = "complete";
            return false;
        }
        this.intro.start(performance.now());
        this.rotation = 0;
        this.lastFrame = 0;
        const nodes = [ ...this.network.nodes ], rank = new Map([ ...nodes ].sort((a, b) => b.degree - a.degree).map((node, index) => [ node.id, index ]));
        nodes.sort((a, b) => this.data.categories.indexOf(a.listed ? a.category : "Внешние каналы") - this.data.categories.indexOf(b.listed ? b.category : "Внешние каналы") || b.degree - a.degree);
        this.introOrder = new Map(nodes.map((node, index) => [ node.id, {
            index: index,
            rank: rank.get(node.id)
        } ]));
        document.body.dataset.intro = "playing";
        document.querySelector("#intro-skip").hidden = false;
        document.querySelectorAll(introPanels).forEach(element => element.inert = true);
        d3.select(this.canvas).interrupt();
        this.fit(false);
        this.invalidate();
        return true;
    }
    finishIntro() {
        if (!this.intro.active) return;
        this.intro.skip();
        document.body.dataset.intro = "complete";
        this.canvas.dataset.introPhase = "complete";
        const skip = document.querySelector("#intro-skip"), restoreFocus = document.activeElement === skip;
        skip.hidden = true;
        document.querySelectorAll(introPanels).forEach(element => element.inert = false);
        this.fit();
        this.invalidate();
        if (restoreFocus) this.canvas.focus({
            preventScroll: true
        });
    }
    consumeIntro() {
        if (!this.intro.active) return false;
        this.finishIntro();
        return true;
    }
    radius(node) {
        return Math.min(24, 2.8 + Math.pow(node.degree || 0, .68) * 1.5);
    }
    readTheme() {
        super.readTheme();
        this.colors.bg = this.dark ? "#080808" : "#f5f5f0";
        this.colors.fg = this.dark ? "#f1f1ed" : "#11130e";
    }
    viewArea() {
        if (this.intro?.active) return {
            left: this.width * .08,
            right: this.width * .92,
            top: 50,
            bottom: this.height - 50,
            width: this.width * .84,
            height: this.height - 100
        };
        const mobile = this.width <= 800, left = mobile ? 20 : document.querySelector("#filters").getBoundingClientRect().right + 20, right = mobile ? this.width - 20 : document.querySelector("#details").getBoundingClientRect().left - 20;
        const top = mobile ? 285 : 145, bottom = this.height - (mobile ? 125 : 85);
        return {
            left: left,
            right: right,
            top: top,
            bottom: bottom,
            width: Math.max(180, right - left),
            height: Math.max(160, bottom - top)
        };
    }
    fit(animate = true) {
        const points = [ ...this.targets ].filter(([id]) => this.network?.byId.has(id) && (this.state?.mode !== "orbit" || !this.focusIds || this.focusIds.has(id))).map(([, point]) => point);
        if (!points.length) return;
        const area = this.viewArea(), cx = (area.left + area.right) / 2, cy = (area.top + area.bottom) / 2;
        const xs = points.map(point => point[0]), ys = points.map(point => point[1]), x0 = d3.min(xs), x1 = d3.max(xs), y0 = d3.min(ys), y1 = d3.max(ys), mx = (x0 + x1) / 2, my = (y0 + y1) / 2;
        this.worldCenter = [ mx, my ];
        const circular = this.state?.mode === "network", radii = points.map(point => Math.hypot(point[0] - mx, point[1] - my)).sort((a, b) => a - b), diameter = circular ? radii[Math.floor((radii.length - 1) * .95)] * 2 + 55 : 0;
        const scale = Math.max(.03, Math.min(1.4, (area.width - 25) / (circular ? diameter : x1 - x0 + 125), (area.height - 25) / (circular ? diameter : y1 - y0 + 125)));
        const transform = d3.zoomIdentity.translate(cx, cy).scale(scale).translate(-mx, -my), selection = d3.select(this.canvas);
        selection.interrupt();
        if (animate && !matchMedia("(prefers-reduced-motion: reduce)").matches) selection.transition().duration(750).call(this.zoom.transform, transform); else selection.call(this.zoom.transform, transform);
    }
    drawDial(ctx, frame, radius) {
        if (!frame || frame.dialAlpha <= 0) return;
        const cx = this.width / 2, cy = this.height / 2;
        ctx.globalAlpha = frame.dialAlpha;
        ctx.strokeStyle = this.dark ? "#343432" : "#c7c9c0";
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.arc(cx, cy, radius + 9, 0, Math.PI * 2);
        ctx.stroke();
        ctx.strokeStyle = this.colors.blue;
        ctx.globalAlpha = frame.dialAlpha * .55;
        ctx.beginPath();
        ctx.arc(cx, cy, radius, -Math.PI / 2, -Math.PI / 2 + frame.dial * Math.PI * 2);
        ctx.stroke();
        for (let tick = 0; tick < 60 * frame.dial; tick++) {
            const angle = tick * Math.PI / 30 - Math.PI / 2, r1 = radius + 6, r2 = radius + (tick % 5 ? 11 : 16);
            ctx.strokeStyle = this.dark ? "#94948d" : "#76796e";
            ctx.globalAlpha = frame.dialAlpha * .6;
            ctx.beginPath();
            ctx.moveTo(cx + Math.cos(angle) * r1, cy + Math.sin(angle) * r1);
            ctx.lineTo(cx + Math.cos(angle) * r2, cy + Math.sin(angle) * r2);
            ctx.stroke();
        }
        const angle = -Math.PI / 2 + frame.dial * Math.PI * 2;
        ctx.globalAlpha = frame.dialAlpha;
        ctx.fillStyle = this.colors.blue;
        ctx.beginPath();
        ctx.arc(cx + Math.cos(angle) * radius, cy + Math.sin(angle) * radius, 2.4, 0, Math.PI * 2);
        ctx.fill();
    }
    draw(time) {
        this.frame = 0;
        if (!this.network || this.hidden || this.state.tab !== "map") return;
        const moving = this.interpolate(time), ctx = this.ctx, dt = Math.min(80, Math.max(0, time - (this.lastFrame || time)));
        this.lastFrame = time;
        const reduced = matchMedia("(prefers-reduced-motion: reduce)").matches;
        if (this.intro.active && (reduced || !this.state.motion || this.intro.sample(time).complete)) this.finishIntro();
        const introFrame = this.intro.active ? this.intro.sample(time) : null;
        this.canvas.dataset.introPhase = introFrame ? introFrame.elapsed < 1750 ? "dial" : "expand" : "complete";
        document.querySelector("#intro-replay").disabled = reduced || !this.state.motion;
        const spin = this.state.motion && !reduced && this.state.mode === "network" && !this.selected && !this.relation && !this.hover && time > (this.touchPause || 0);
        if (spin && !introFrame) this.rotation += dt * 85e-7; else if (introFrame && introFrame.elapsed > 1750) this.rotation += dt * 18e-5 * Math.pow(.45, (introFrame.elapsed - 1750) / 1e3);
        const angle = this.state.mode === "network" ? this.rotation : 0, c = Math.cos(angle), s = Math.sin(angle), center = this.worldCenter || [ 0, 0 ];
        const dialRadius = Math.min(this.width, this.height) * (this.width <= 800 ? .3 : .2), alphaById = new Map, travelById = new Map;
        ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
        ctx.clearRect(0, 0, this.width, this.height);
        ctx.fillStyle = this.colors.bg;
        ctx.fillRect(0, 0, this.width, this.height);
        this.drawDial(ctx, introFrame, dialRadius);
        const positions = new Map([ ...this.positions ].map(([id, point]) => {
            const x = point[0] - center[0], y = point[1] - center[1], target = [ this.transform.applyX(center[0] + x * c - y * s), this.transform.applyY(center[1] + x * s + y * c) ];
            if (!introFrame) return [ id, target ];
            const order = this.introOrder.get(id);
            if (!order) {
                const travel = d3.easeCubicInOut(introFrame.threads);
                return [ id, [ this.width / 2 + (target[0] - this.width / 2) * travel, this.height / 2 + (target[1] - this.height / 2) * travel ] ];
            }
            const item = this.intro.node(order.index, this.network.nodes.length, order.rank, time), theta = order.index / this.network.nodes.length * Math.PI * 2 - Math.PI / 2;
            const ring = [ this.width / 2 + Math.cos(theta) * dialRadius, this.height / 2 + Math.sin(theta) * dialRadius ];
            alphaById.set(id, item.alpha);
            travelById.set(id, item.travel);
            return [ id, [ ring[0] + (target[0] - ring[0]) * item.travel, ring[1] + (target[1] - ring[1]) * item.travel ] ];
        }));
        const focus = this.hover?.kind === "node" ? this.hover.id : this.selected, focusLinks = new Set(this.network.links.filter(edge => edge.a === focus || edge.b === focus).map(edge => edge.id));
        const selectedEdge = this.network.links.find(edge => edge.id === this.relation || edge.id === this.hover?.id), active = new Set([ focus ]);
        for (const edge of this.network.links) if (edge.a === focus || edge.b === focus) {
            active.add(edge.a);
            active.add(edge.b);
        }
        if (selectedEdge) {
            active.add(selectedEdge.a);
            active.add(selectedEdge.b);
        }
        const focusOn = Boolean(focus || selectedEdge), scale = this.transform.k;
        this.screenLinks = [];
        let flows = false, curved = 0, straight = 0;
        for (const edge of this.network.links) {
            const a = positions.get(edge.a), b = positions.get(edge.b);
            if (!a || !b) continue;
            const hot = focusLinks.has(edge.id) || edge === selectedEdge, color = LINK_COLORS[dominant(edge)], curve = relationCurve(a, b, edge.id, {
                straight: edge.kind === "author",
                waypoint: this.state.mode === "network" ? positions.get(routeId(edge.id)) : null
            });
            const mid = quadraticPoint(curve, .5), isCurved = Math.hypot(mid[0] - (a[0] + b[0]) / 2, mid[1] - (a[1] + b[1]) / 2) > 2;
            isCurved ? curved++ : straight++;
            const visible = introFrame ? introFrame.threads * Math.min(alphaById.get(edge.a) || 0, alphaById.get(edge.b) || 0) : 1;
            ctx.globalAlpha = (focusOn ? hot ? .85 : .03 : edge.kind === "author" ? .35 : .23) * visible;
            ctx.strokeStyle = color;
            ctx.lineWidth = hot ? 1.3 : .65;
            ctx.setLineDash(edge.types?.title === edge.count || edge.unavailable === edge.count ? [ 3, 4 ] : []);
            ctx.beginPath();
            ctx.moveTo(...a);
            ctx.quadraticCurveTo(...curve[1], ...b);
            ctx.stroke();
            ctx.setLineDash([]);
            this.screenLinks.push({
                edge: edge,
                a: a,
                b: b,
                mid: mid,
                curve: curve
            });
            if (edge.kind !== "author" && visible > .3) {
                ctx.globalAlpha = (hot ? .9 : .28) * visible;
                ctx.fillStyle = hot ? this.colors.fg : color;
                ctx.fillRect(mid[0] - .7, mid[1] - .7, 1.4, 1.4);
            }
            if (!introFrame && edge.kind !== "author" && (hot || this.state.counts && this.network.links.length < 1e3)) {
                ctx.globalAlpha = .95;
                ctx.font = "11px Consolas,monospace";
                const text = String(edge.count), width = ctx.measureText(text).width + 8;
                ctx.fillStyle = this.colors.bg;
                ctx.fillRect(mid[0] - width / 2, mid[1] - 8, width, 16);
                ctx.textAlign = "center";
                ctx.fillStyle = color;
                ctx.fillText(text, mid[0], mid[1] + 4);
            }
            if (!introFrame && edge.kind !== "author" && this.state.motion && !reduced && (hot || !focusOn && edge.count >= 6 && this.network.links.length < 1500)) {
                flows = true;
                for (const direction of edge.directions) {
                    const progress = (time / 5e3 + this.hash(edge.id) % 101 / 101) % 1, t = direction.from === edge.a ? progress : 1 - progress, point = quadraticPoint(curve, t);
                    ctx.globalAlpha = hot ? .95 : .75;
                    ctx.fillStyle = color;
                    ctx.beginPath();
                    ctx.arc(...point, hot ? 2 : 1.2, 0, Math.PI * 2);
                    ctx.fill();
                }
            }
            if (!introFrame && hot && edge.kind !== "author") for (const direction of edge.directions) {
                const radius = this.radius(this.network.byId.get(direction.to) || {}) * Math.min(1.4, Math.sqrt(scale)), arrow = curveArrow(curve, direction.to === edge.b, radius);
                ctx.globalAlpha = .9;
                ctx.fillStyle = color;
                ctx.beginPath();
                ctx.moveTo(arrow.x, arrow.y);
                ctx.lineTo(arrow.x - Math.cos(arrow.angle - .5) * 6, arrow.y - Math.sin(arrow.angle - .5) * 6);
                ctx.lineTo(arrow.x - Math.cos(arrow.angle + .5) * 6, arrow.y - Math.sin(arrow.angle + .5) * 6);
                ctx.fill();
            }
        }
        this.screenNodes = [];
        const labels = [];
        let portraits = 0;
        const ordered = [ ...this.network.nodes ].sort((a, b) => a.degree - b.degree || Number(a.id === focus) - Number(b.id === focus));
        for (const node of ordered) {
            const point = positions.get(node.id);
            if (!point || point[0] < -50 || point[0] > this.width + 50 || point[1] < -50 || point[1] > this.height + 50) continue;
            const targetRadius = Math.max(1.8, this.radius(node) * Math.min(1.4, Math.sqrt(scale))), radius = introFrame ? Math.min(9, targetRadius) + (targetRadius - Math.min(9, targetRadius)) * (travelById.get(node.id) || 0) : targetRadius, hot = active.has(node.id), focused = node.id === focus, category = node.listed ? node.category : "Внешние каналы";
            let alpha = (focusOn && !hot ? .16 : 1) * (introFrame ? alphaById.get(node.id) || 0 : 1);
            if (this.state.highlightCategory && category !== this.state.highlightCategory && !hot) alpha *= .14;
            if (alpha < .01) continue;
            const color = categoryColor(category, this.data.categories);
            this.screenNodes.push({
                node: node,
                x: point[0],
                y: point[1],
                r: radius
            });
            ctx.globalAlpha = alpha;
            if ((node.degree >= 6 || focused) && radius >= 5) {
                const glow = ctx.createRadialGradient(...point, radius * .4, ...point, radius * 3);
                glow.addColorStop(0, color + "45");
                glow.addColorStop(1, color + "00");
                ctx.fillStyle = glow;
                ctx.beginPath();
                ctx.arc(...point, radius * 3, 0, Math.PI * 2);
                ctx.fill();
            }
            const image = this.state.avatars && radius >= 4 ? this.avatarStore?.image(node.id) : null;
            if (image) {
                portraits++;
                ctx.save();
                ctx.beginPath();
                ctx.arc(...point, radius, 0, Math.PI * 2);
                ctx.clip();
                ctx.drawImage(image, point[0] - radius, point[1] - radius, radius * 2, radius * 2);
                ctx.restore();
            } else if (node.listed && !node.partner && node.degree >= 3) {
                ctx.fillStyle = this.colors.bg;
                ctx.beginPath();
                ctx.arc(...point, radius, 0, Math.PI * 2);
                ctx.fill();
                ctx.strokeStyle = color;
                ctx.lineWidth = Math.max(1, radius * .23);
                ctx.stroke();
                ctx.fillStyle = color;
                ctx.beginPath();
                ctx.arc(...point, radius * .28, 0, Math.PI * 2);
                ctx.fill();
            } else {
                ctx.fillStyle = color;
                ctx.beginPath();
                ctx.arc(...point, radius, 0, Math.PI * 2);
                ctx.fill();
            }
            if (image || focused || node.partner) {
                ctx.strokeStyle = focused ? this.colors.fg : color;
                ctx.lineWidth = focused ? 1.8 : 1;
                ctx.beginPath();
                ctx.arc(...point, radius + (focused ? 3 : 1.6), 0, Math.PI * 2);
                ctx.stroke();
            }
            if (!introFrame && (focused || hot && focusOn || this.state.nameMode === "key" && node.degree >= 10 || this.state.nameMode === "all" || this.state.labels || this.state.mode === "authors")) labels.push({
                node: node,
                point: point,
                radius: radius,
                focused: focused,
                alpha: alpha
            });
        }
        const occupied = [];
        labels.sort((a, b) => Number(b.focused) - Number(a.focused) || b.node.degree - a.node.degree);
        for (const {node: node, point: point, radius: radius, focused: focused, alpha: alpha} of labels) {
            ctx.font = (focused ? "500 15px" : "13px") + " NeoSans,Arial,sans-serif";
            const name = node.name.length > 38 ? node.name.slice(0, 36) + "…" : node.name, width = ctx.measureText(name).width, right = point[0] < this.width * .5, x = point[0] + (right ? -radius - 8 : radius + 8), box = {
                l: right ? x - width : x,
                r: right ? x : x + width,
                t: point[1] - 10,
                b: point[1] + 9
            };
            if (!focused && occupied.some(other => box.l < other.r + 4 && box.r > other.l - 4 && box.t < other.b + 2 && box.b > other.t - 2)) continue;
            occupied.push(box);
            ctx.globalAlpha = alpha * .95;
            ctx.textAlign = right ? "right" : "left";
            ctx.strokeStyle = this.colors.bg;
            ctx.lineWidth = 3;
            ctx.strokeText(name, x, point[1] + 4);
            ctx.fillStyle = this.colors.fg;
            ctx.fillText(name, x, point[1] + 4);
        }
        if (!introFrame && this.state.mode !== "authors") {
            ctx.globalAlpha = .8;
            ctx.font = "11px Consolas,monospace";
            ctx.fillStyle = this.colors.fg;
            ctx.textAlign = "center";
            for (const group of this.groupLabels) ctx.fillText(group.name.slice(0, 30) + " · " + group.count, this.transform.applyX(group.x), this.transform.applyY(group.y));
        }
        ctx.globalAlpha = 1;
        this.canvas.dataset.avatarsRendered = String(portraits);
        this.canvas.dataset.curvedLinks = String(curved);
        this.canvas.dataset.straightLinks = String(straight);
        document.querySelector("#rotation-label").textContent = "θ " + (angle * 180 / Math.PI % 360).toFixed(1) + "°";
        document.querySelector("#zoom-label").textContent = "×" + scale.toFixed(2);
        if (moving || spin || flows || this.intro.active) this.frame = requestAnimationFrame(next => {
            if (!this.lastDraw || next - this.lastDraw > 32) {
                this.lastDraw = next;
                this.draw(next);
            } else {
                this.frame = 0;
                this.invalidate();
            }
        });
    }
}