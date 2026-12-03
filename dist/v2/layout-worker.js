importScripts("/vendor/d3.min.js");

onmessage = function(event) {
    const job = event.data, degree = new Map(job.nodes.map(n => [ n.id, 0 ]));
    for (const edge of job.links) {
        degree.set(edge.a, (degree.get(edge.a) || 0) + 1);
        degree.set(edge.b, (degree.get(edge.b) || 0) + 1);
    }
    const channels = job.nodes.map((n, i) => ({
        ...n,
        degree: degree.get(n.id) || 0,
        x: n.x ?? Math.cos(i * 2.399963) * Math.sqrt(i + 1) * 23,
        y: n.y ?? Math.sin(i * 2.399963) * Math.sqrt(i + 1) * 23
    }));
    const byId = new Map(channels.map(n => [ n.id, n ])), routes = [], links = [];
    for (const [i, edge] of job.links.entries()) {
        if (edge.kind === "author") {
            links.push({
                source: edge.a,
                target: edge.b,
                author: true
            });
            continue;
        }
        const a = byId.get(edge.a), b = byId.get(edge.b);
        if (!a || !b) continue;
        const route = {
            id: "route:" + edge.id,
            route: true,
            r: 1.5,
            degree: 0,
            x: (a.x + b.x) / 2 + Math.cos(i * 2.399963) * 20,
            y: (a.y + b.y) / 2 + Math.sin(i * 2.399963) * 20
        };
        routes.push(route);
        links.push({
            source: edge.a,
            target: route.id
        }, {
            source: route.id,
            target: edge.b
        });
    }
    const nodes = [ ...channels, ...routes ];
    const sim = d3.forceSimulation(nodes).stop().alphaDecay(.022).velocityDecay(.38).force("links", d3.forceLink(links).id(n => n.id).distance(edge => edge.author ? 48 : 38).strength(edge => edge.author ? .6 : .28)).force("charge", d3.forceManyBody().strength(n => n.route ? -10 : -100 - n.degree * 14).distanceMax(1200)).force("collision", d3.forceCollide(n => n.route ? 2.5 : n.r * 1.6 + 4).iterations(2)).force("x", d3.forceX(0).strength(.023)).force("y", d3.forceY(0).strength(.023));
    const steps = nodes.length > 4e3 ? 175 : 260;
    function viewPositions() {
        const weight = d3.sum(channels, n => 1 + Math.sqrt(n.degree)), cx = d3.sum(channels, n => n.x * (1 + Math.sqrt(n.degree))) / (weight || 1), cy = d3.sum(channels, n => n.y * (1 + Math.sqrt(n.degree))) / (weight || 1);
        const distances = channels.map(n => Math.hypot(n.x - cx, n.y - cy)).sort((a, b) => a - b), radius = distances[Math.floor((distances.length - 1) * .95)] || 1;
        return nodes.map(n => {
            const x = n.x - cx, y = n.y - cy, r = Math.hypot(x, y), factor = r ? Math.min(7, Math.pow(r / radius, -.34)) : 1;
            return [ n.id, cx + x * factor, cy + y * factor ];
        });
    }
    for (let i = 0; i < steps; i++) {
        sim.tick();
        if (i === 30 || i === 100 || i === steps - 1) postMessage({
            request: job.request,
            done: i === steps - 1,
            positions: viewPositions()
        });
    }
};