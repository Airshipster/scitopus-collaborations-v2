export const routeId = id => "route:" + id;

export function stableHash(value) {
    let hash = 2166136261;
    for (const char of String(value)) {
        hash ^= char.charCodeAt(0);
        hash = Math.imul(hash, 16777619);
    }
    return hash >>> 0;
}

export function quadraticPoint([a, c, b], t) {
    const u = 1 - t;
    return [ u * u * a[0] + 2 * u * t * c[0] + t * t * b[0], u * u * a[1] + 2 * u * t * c[1] + t * t * b[1] ];
}

export function quadraticTangent([a, c, b], t) {
    return [ 2 * ((1 - t) * (c[0] - a[0]) + t * (b[0] - c[0])), 2 * ((1 - t) * (c[1] - a[1]) + t * (b[1] - c[1])) ];
}

export function relationCurve(a, b, id, {straight: straight = false, waypoint: waypoint = null} = {}) {
    const dx = b[0] - a[0], dy = b[1] - a[1], length = Math.hypot(dx, dy), mid = [ (a[0] + b[0]) / 2, (a[1] + b[1]) / 2 ];
    if (straight || !length) return [ a, mid, b ];
    if (waypoint) return [ a, [ 2 * waypoint[0] - mid[0], 2 * waypoint[1] - mid[1] ], b ];
    const seed = stableHash(id), bend = Math.min(100, length * (.09 + seed % 11 * .012)) * (seed & 1 ? 1 : -1);
    return [ a, [ mid[0] - dy / length * bend * 2, mid[1] + dx / length * bend * 2 ], b ];
}

function segmentDistance(x, y, a, b) {
    const dx = b[0] - a[0], dy = b[1] - a[1], t = Math.max(0, Math.min(1, ((x - a[0]) * dx + (y - a[1]) * dy) / (dx * dx + dy * dy || 1)));
    return Math.hypot(x - a[0] - t * dx, y - a[1] - t * dy);
}

export function curveDistance(curve, x, y) {
    const [a, c, b] = curve;
    if (x < Math.min(a[0], c[0], b[0]) - 6 || x > Math.max(a[0], c[0], b[0]) + 6 || y < Math.min(a[1], c[1], b[1]) - 6 || y > Math.max(a[1], c[1], b[1]) + 6) return Infinity;
    const curvature = Math.hypot(a[0] - 2 * c[0] + b[0], a[1] - 2 * c[1] + b[1]);
    const steps = Math.max(8, Math.min(100, Math.ceil(Math.sqrt(curvature) * 1.2)));
    let previous = a, distance = Infinity;
    for (let i = 1; i <= steps; i++) {
        const point = quadraticPoint(curve, i / steps);
        distance = Math.min(distance, segmentDistance(x, y, previous, point));
        previous = point;
    }
    return distance;
}

export function curveArrow(curve, forward, targetRadius) {
    const end = forward ? 1 : 0, tip = quadraticPoint(curve, end), tangent = quadraticTangent(curve, end), sign = forward ? 1 : -1;
    const angle = Math.atan2(tangent[1] * sign, tangent[0] * sign);
    return {
        x: tip[0] - Math.cos(angle) * (targetRadius + 5),
        y: tip[1] - Math.sin(angle) * (targetRadius + 5),
        angle: angle
    };
}