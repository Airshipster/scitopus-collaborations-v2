importScripts("/vendor/d3.min.js");

onmessage = function(event) {
    const job = event.data;
    const count = job.nodes.length;
    const nodes = job.nodes.map((n, i) => ({
        id: n.id,
        x: n.x ?? Math.cos(i * 2.399963) * Math.sqrt(i + 1) * 19,
        y: n.y ?? Math.sin(i * 2.399963) * Math.sqrt(i + 1) * 19,
        r: n.r
    }));
    const links = job.links.map(l => ({
        source: l.a,
        target: l.b,
        author: l.kind === "author"
    }));
    const simulation = d3.forceSimulation(nodes).stop().force("links", d3.forceLink(links).id(n => n.id).distance(l => l.author ? 43 : 75).strength(l => l.author ? .5 : .14)).force("charge", d3.forceManyBody().strength(-85).distanceMax(650)).force("collision", d3.forceCollide(n => n.r + 6).iterations(1)).force("x", d3.forceX(0).strength(.027)).force("y", d3.forceY(0).strength(.027));
    const steps = count > 1500 ? 165 : 210;
    for (let i = 0; i < steps; i++) {
        simulation.tick();
        if (i === 35 || i === 95 || i === steps - 1) postMessage({
            request: job.request,
            done: i === steps - 1,
            positions: nodes.map(n => [ n.id, n.x, n.y ])
        });
    }
};