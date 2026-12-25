// Fuller's geodesic projection on a regular icosahedron. The cuts run
// towards the poles so the middle ten faces form one continuous sweep.
function createFuller(center, vertical, apply) {
  const edge = Math.acos(1 / Math.sqrt(5));
  const altitude = (edge * Math.sqrt(3)) / 2;
  const half = Math.tan(edge / 2);
  const orient = (along, across, z) => (vertical ? [across, along, z] : [along, across, z]);
  const pole = orient(0, -1, 0),
    opposite = orient(0, 1, 0);
  function vertex(i, y) {
    const angle = center + ((i - 2.75) * 2 * Math.PI) / 5;
    return orient(
      (2 * Math.sin(angle)) / Math.sqrt(5),
      y / Math.sqrt(5),
      (2 * Math.cos(angle)) / Math.sqrt(5)
    );
  }
  const faces = [];
  function face(a, b, c, x, y, dx, dy) {
    faces.push({ vertices: [a, b, c], x: x * edge, y: y * altitude, dx: dx * edge, dy: dy * altitude });
  }
  for (let i = 0; i < 5; i++) {
    const a = vertex(i, -1),
      b = vertex(i + 1, -1),
      c = vertex(i + 0.5, 1),
      d = vertex(i + 1.5, 1);
    face(a, b, pole, i, 1, 1, -1);
    face(a, b, c, i, 1, 1, 1);
    face(d, c, b, i + 1.5, 2, -1, -1);
    face(c, d, opposite, i + 0.5, 2, 1, 1);
  }

  // Convert each chord fraction to a great-circle arc fraction. The three
  // line coordinates have a common offset from their barycentric average.
  const arc = (t) => 0.5 + Math.atan((2 * t - 1) * half) / edge;
  function project(face, point) {
    const a = arc(point[0]),
      b = arc(point[1]),
      c = arc(point[2]);
    return [face.x + (face.dx * (1 + b - a)) / 2, face.y + (face.dy * (1 + 2 * c - a - b)) / 3];
  }

  // Intersect the camera frustum with each triangle before projecting.
  // A single camera may cross a cut or contain an entire facet.
  function bounds(matrix, w, h, focal) {
    let start = Infinity,
      end = -Infinity,
      low = Infinity,
      high = -Infinity;
    for (const face of faces) {
      const local = face.vertices.map((v) => apply(matrix, v));
      let polygon = [
        [1, 0, 0],
        [0, 1, 0],
        [0, 0, 1],
      ];
      for (let side = 0; side < 4 && polygon.length; side++) {
        const axis = side >> 1,
          size = axis ? h : w;
        const d = local.map((v) => size * 0.5 * v[2] + (side % 2 ? 1 : -1) * focal * v[axis]);
        const distance = (p) => d[0] * p[0] + d[1] * p[1] + d[2] * p[2];
        const output = [];
        let prev = polygon.at(-1),
          a = distance(prev);
        for (const next of polygon) {
          const b = distance(next);
          if (a >= 0 !== b >= 0) {
            const t = a / (a - b);
            output.push(prev.map((v, k) => v + (next[k] - v) * t));
          }
          if (b >= 0) output.push(next);
          prev = next;
          a = b;
        }
        polygon = output;
      }
      if (polygon.length < 3) continue;
      let prev = polygon.at(-1);
      for (const next of polygon) {
        const delta = next.map((v, k) => v - prev[k]);
        const span = Math.max(...delta.map(Math.abs));
        const count = Math.max(1, Math.ceil(64 * span));
        // Bound the interpolation error of the curved arc coordinates.
        const margin = edge * (span / count) ** 2;
        for (let j = 0; j <= count; j++) {
          const [x, y] = project(
            face,
            prev.map((v, k) => v + (delta[k] * j) / count)
          );
          start = Math.min(start, x - margin);
          end = Math.max(end, x + margin);
          low = Math.min(low, y - margin);
          high = Math.max(high, y + margin);
        }
        prev = next;
      }
    }
    // The sampling margin is only needed inside the net. Clamping its
    // exterior prevents an empty rim and makes the 20-face extent exact.
    return {
      start: Math.max(0, start),
      end: Math.min(5.5 * edge, end),
      low: Math.max(0, low),
      high: Math.min(3 * altitude, high),
    };
  }

  // Address a facet directly from its row and column. Reuse one ray
  // per render and solve for the common arc offset without allocations.
  function ray(along, across, out) {
    const x = along / edge,
      y = across / altitude;
    if (x < -1e-12 || x > 5.5 + 1e-12 || y < -1e-12 || y > 3 + 1e-12) return false;
    let c = y < 1 ? 1 - y : y > 2 ? y - 2 : y - 1;
    const u = x - 0.5 * c - (y > 2 ? 0.5 : 0);
    // Roundoff at the left edge of a polar triangle must not send
    // the ray to the empty notch on the previous triangle.
    const col = Math.min(4, Math.floor(u + 1e-12));
    let b = u - col,
      a = 1 - b - c;
    let index = 4 * col;
    if (y >= 1 && y <= 2) {
      if (a < 0) {
        a = -a;
        b = 1 - b;
        c = 1 - c;
        index += 2;
      } else index++;
    } else if (y > 2) index += 3;
    if (col < 0 || Math.min(a, b, c) < -1e-12) return false;
    let l = Math.tan(edge * (a - 0.5)),
      m = Math.tan(edge * (b - 0.5)),
      n = Math.tan(edge * (c - 0.5));
    // Newton steps on the sum of the three chord fractions. Move all
    // angles together using tangent addition, keeping their differences.
    for (let i = 0; i < 3; i++) {
      const shift = -(l + m + n + half) / (3 + l * l + m * m + n * n);
      l = (l + shift) / (1 - l * shift);
      m = (m + shift) / (1 - m * shift);
      n = (n + shift) / (1 - n * shift);
    }
    a = 0.5 + l / (2 * half);
    b = 0.5 + m / (2 * half);
    c = 1 - a - b;
    const vertices = faces[index].vertices;
    for (let k = 0; k < 3; k++) out[k] = a * vertices[0][k] + b * vertices[1][k] + c * vertices[2][k];
    return true;
  }
  function guides(plan) {
    return faces.map(({ x, y, dx, dy }) =>
      [
        [x, y],
        [x + dx, y],
        [x + dx / 2, y + dy],
      ].map(([u, v]) => [
        (((vertical ? v : u) - plan.left) * plan.width) / plan.sx,
        (((vertical ? u : v) - plan.top) * plan.height) / plan.sy,
      ])
    );
  }
  return { ray, bounds, guides, faces, project, edge, altitude };
}
if (typeof module !== 'undefined') module.exports = createFuller;
