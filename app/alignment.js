// All image coordinates are centered and measured in units of the long side.
// The same calibration works for the registration, preview and export rasters.
function createAlignment() {
  const { sqrt, abs, min, max, round, hypot } = Math;
  const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
  const cross = (a, b) => [
    a[1] * b[2] - a[2] * b[1],
    a[2] * b[0] - a[0] * b[2],
    a[0] * b[1] - a[1] * b[0],
  ];
  const unit = (a) => {
    const s = 1 / (hypot(...a) || 1);
    return a.map((x) => x * s);
  };
  const eye = () => [1, 0, 0, 0, 1, 0, 0, 0, 1];
  const transpose = (a) => [a[0], a[3], a[6], a[1], a[4], a[7], a[2], a[5], a[8]];
  function apply(m, [x, y, z]) {
    return [
      x * m[0] + y * m[1] + z * m[2],
      x * m[3] + y * m[4] + z * m[5],
      x * m[6] + y * m[7] + z * m[8],
    ];
  }
  function mul(a, b) {
    const c = [];
    for (let i = 0; i < 9; i += 3)
      for (let j = 0; j < 3; j++) c.push(a[i] * b[j] + a[i + 1] * b[j + 3] + a[i + 2] * b[j + 6]);
    return c;
  }
  function rotation(x, y, z) {
    const t = hypot(x, y, z);
    if (t < 1e-12) return eye();
    x /= t;
    y /= t;
    z /= t;
    const c = Math.cos(t),
      s = Math.sin(t),
      d = 1 - c;
    return [
      c + d * x * x,
      d * x * y - s * z,
      d * x * z + s * y,
      d * y * x + s * z,
      c + d * y * y,
      d * y * z - s * x,
      d * z * x - s * y,
      d * z * y + s * x,
      c + d * z * z,
    ];
  }
  function median(arr) {
    arr.sort((a, b) => a - b);
    const i = arr.length >> 1;
    return arr.length % 2 ? arr[i] : (arr[i - 1] + arr[i]) / 2;
  }
  function random(seed) {
    return () => (seed = (Math.imul(1664525, seed) + 1013904223) >>> 0) / 4294967296;
  }
  function solve(a, b) {
    const n = b.length;
    for (let i = 0; i < n; i++) {
      let k = i;
      for (let j = i + 1; j < n; j++) if (abs(a[j][i]) > abs(a[k][i])) k = j;
      [a[i], a[k]] = [a[k], a[i]];
      [b[i], b[k]] = [b[k], b[i]];
      if (abs(a[i][i]) < 1e-12) return null;
      for (let j = i + 1; j < n; j++) {
        const s = a[j][i] / a[i][i];
        for (let l = i; l < n; l++) a[j][l] -= a[i][l] * s;
        b[j] -= b[i] * s;
      }
    }
    for (let i = n - 1; i >= 0; i--) {
      for (let j = i + 1; j < n; j++) b[i] -= a[i][j] * b[j];
      b[i] /= a[i][i];
    }
    return b;
  }

  // Shi-Tomasi corners with subpixel peak interpolation, then a smoothed
  // binary patch descriptor. Spread features over the frame, even in skies.
  // The 5x5 filters all use the same scratch plane. Row-wise accumulation
  // keeps the running column sums in cache and overwrites the input in place.
  function smooth5(a, w, h, tmp) {
    for (let y = 0; y < h; y++) {
      const row = y * w;
      let sum = a[row] + a[row + 1] + a[row + 2] + a[row + 3];
      for (let x = 2; x < w - 2; x++) {
        sum += a[row + x + 2];
        tmp[row + x] = sum;
        sum -= a[row + x - 2];
      }
    }
    for (let p = 2 * w; p < (h - 2) * w; p++) {
      a[p] = (tmp[p - 2 * w] + tmp[p - w] + tmp[p] + tmp[p + w] + tmp[p + 2 * w]) * 0.04;
    }
    return a;
  }
  function features({ width: w, height: h, data }) {
    const n = w * h,
      scale = max(w, h),
      gray = new Float32Array(n);
    for (let i = 0; i < n; i++)
      gray[i] = data[4 * i] * 0.299 + data[4 * i + 1] * 0.587 + data[4 * i + 2] * 0.114;
    const xx = new Float32Array(n),
      yy = new Float32Array(n),
      xy = new Float32Array(n);
    for (let i = w + 1; i < n - w - 1; i++) {
      const gx = gray[i + 1] - gray[i - 1],
        gy = gray[i + w] - gray[i - w];
      xx[i] = gx * gx;
      yy[i] = gy * gy;
      xy[i] = gx * gy;
    }
    const tmp = new Float32Array(n);
    const a = smooth5(xx, w, h, tmp),
      b = smooth5(yy, w, h, tmp),
      c = smooth5(xy, w, h, tmp);
    for (let i = 0; i < n; i++) a[i] = a[i] + b[i] - sqrt((a[i] - b[i]) ** 2 + 4 * c[i] * c[i]);
    const points = [];
    for (let y = 20; y < h - 20; y++)
      for (let x = 20, p = y * w + x; x < w - 20; x++, p++) {
        const v = a[p];
        if (
          v < 24 ||
          v <= a[p - 1] ||
          v < a[p + 1] ||
          v <= a[p - w] ||
          v < a[p + w] ||
          v < a[p - w - 1] ||
          v < a[p - w + 1] ||
          v < a[p + w - 1] ||
          v < a[p + w + 1]
        )
          continue;
        const peak = (d) => (a[p + d] - a[p - d]) / (2 * (2 * v - a[p + d] - a[p - d]) || 1);
        points.push({
          p,
          score: v,
          x: (x + 0.5 + peak(1) - w / 2) / scale,
          y: (y + 0.5 + peak(w) - h / 2) / scale,
        });
      }
    const smooth = smooth5(gray, w, h, tmp),
      rng = random(8371);
    const offset = () => round((rng() + rng() + rng() - 1.5) * 11);
    const offsets = Int32Array.from({ length: 512 }, () => offset() + w * offset());
    const occupied = new Uint8Array(n),
      cells = new Uint8Array(144),
      kept = [];
    const desc = new Int32Array(1400 * 8);
    for (const pt of points.sort((i, j) => j.score - i.score)) {
      const p = pt.p;
      if (occupied[p]) continue;
      const cell = Math.floor(((p % w) * 12) / w) + 12 * Math.floor((p * 12) / n);
      if (cells[cell] >= 22) continue;
      cells[cell]++;
      for (let i = p - 5 * w; i <= p + 5 * w; i += w) occupied.fill(1, i - 5, i + 6);
      for (let k = 0; k < 8; k++) {
        let bits = 0;
        for (let t = k * 64; t < (k + 1) * 64; t += 2)
          bits = (bits << 1) | (smooth[p + offsets[t]] > smooth[p + offsets[t + 1]]);
        desc[kept.length * 8 + k] = bits;
      }
      pt.light = smooth[p];
      kept.push(pt);
      if (kept.length === 1400) break;
    }
    return { points: kept, desc, ...indexDescriptors(desc, kept.length) };
  }

  function popcount(x) {
    x -= (x >>> 1) & 0x55555555;
    x = (x & 0x33333333) + ((x >>> 2) & 0x33333333);
    return (((x + (x >>> 4)) & 0xf0f0f0f) * 0x1010101) >>> 24;
  }
  // Independent bit subsets shortlist similar descriptors. Each bucket is
  // a linked list in typed arrays, avoiding per-point allocations in matching.
  const tables = 16,
    bits = 11,
    buckets = 1 << bits;
  function indexDescriptors(desc, n) {
    const head = new Int16Array(tables * buckets).fill(-1);
    const next = new Int16Array(tables * n),
      key = new Uint16Array(tables * n);
    for (let i = 0, p = 0; i < n; i++) {
      for (let t = 0; t < tables; t++, p++) {
        const value = (desc[i * 8 + (t >> 1)] >>> ((t & 1) * bits)) & (buckets - 1);
        const k = t * buckets + value;
        key[p] = k;
        next[p] = head[k];
        head[k] = i;
      }
    }
    return { head, next, key };
  }
  function match(a, b, exact = false) {
    const m = a.points.length,
      n = b.points.length,
      ad = a.desc,
      bd = b.desc;
    const best = new Uint16Array(n).fill(257),
      back = new Int32Array(n).fill(-1);
    const seen = new Int16Array(n).fill(-1),
      candidates = new Int16Array(n);
    if (exact) for (let j = 0; j < n; j++) candidates[j] = j;
    const pairs = [];
    for (let i = 0; i < m; i++) {
      let count = exact ? n : 0;
      if (!exact)
        for (let t = 0; t < tables; t++) {
          for (let j = b.head[a.key[i * tables + t]]; j !== -1; j = b.next[j * tables + t]) {
            if (seen[j] === i) continue;
            seen[j] = i;
            candidates[count++] = j;
          }
        }
      let first = 257,
        second = 257,
        index = -1;
      const x = i * 8;
      for (let k = 0; k < count; k++) {
        const j = candidates[k],
          y = j * 8;
        const d =
          popcount(ad[x] ^ bd[y]) +
          popcount(ad[x + 1] ^ bd[y + 1]) +
          popcount(ad[x + 2] ^ bd[y + 2]) +
          popcount(ad[x + 3] ^ bd[y + 3]) +
          popcount(ad[x + 4] ^ bd[y + 4]) +
          popcount(ad[x + 5] ^ bd[y + 5]) +
          popcount(ad[x + 6] ^ bd[y + 6]) +
          popcount(ad[x + 7] ^ bd[y + 7]);
        if (d < best[j]) {
          best[j] = d;
          back[j] = i;
        }
        if (d < first) {
          second = first;
          first = d;
          index = j;
        } else if (d < second) second = d;
      }
      // Approximate matching may miss the second neighbor. Be conservative.
      if (first < (exact ? 86 : 65) && first < second * (exact ? 0.87 : 0.8))
        pairs.push({ a: a.points[i], b: b.points[index], i, index, first });
    }
    return pairs.filter((p) => back[p.index] === p.i).sort((p, q) => p.first - q.first);
  }

  // Two rays determine a camera rotation. RANSAC tests different focal lengths
  // to distinguish a turning camera from an approximately flat, translated scan.
  function basis(u, v) {
    const w = unit(cross(u, v));
    return [...u, ...cross(w, u), ...w];
  }
  const ray = (p, f) => unit([p.x, p.y, f]);
  function fit(matches) {
    if (matches.length < 7) return null;
    const rng = random(37);
    let best = null;
    for (const f of [0.92, 0.65, 1.2, 0.5, 1.7, 2.5, 0.38, 4, 8, 32]) {
      const points = matches.map((m) => ({ u: ray(m.a, f), v: ray(m.b, f), m }));
      let score = 0,
        result;
      const tol = (0.005 / f) ** 2;
      let budget = 140;
      for (let k = 0; k < budget; k++) {
        const pool = k < 45 ? min(20, points.length) : points.length;
        const p = points[Math.floor(rng() * pool)],
          q = points[Math.floor(rng() * pool)];
        if (hypot(p.m.a.x - q.m.a.x, p.m.a.y - q.m.a.y) < 0.05) continue;
        const R = mul(transpose(basis(p.u, q.u)), basis(p.v, q.v));
        let support = 0;
        const inliers = [];
        for (let pi = 0; pi < points.length; pi++) {
          const { u, v, m } = points[pi];
          const x = R[0] * v[0] + R[1] * v[1] + R[2] * v[2] - u[0];
          const y = R[3] * v[0] + R[4] * v[1] + R[5] * v[2] - u[1];
          const z = R[6] * v[0] + R[7] * v[1] + R[8] * v[2] - u[2];
          const e = (x * x + y * y + z * z) / tol;
          if (e < 1) {
            support += 1 - e;
            inliers.push(m);
          }
        }
        if (support > score) {
          score = support;
          result = { f, inliers, score };
          budget = min(budget, max(18, 10 * (points.length / inliers.length) ** 2));
        }
      }
      if (result && (!best || score > best.score)) best = result;
    }
    if (
      !best ||
      best.inliers.length < 7 ||
      best.score < 5 ||
      best.inliers.length < matches.length * 0.09
    )
      return null;
    const xs = best.inliers.map((m) => m.a.x),
      ys = best.inliers.map((m) => m.a.y);
    if (hypot(max(...xs) - min(...xs), max(...ys) - min(...ys)) < 0.09) return null;
    return best;
  }

  // Jointly minimize distances between matched world rays. For a small
  // camera rotation dw, the derivative of a ray u is dw cross u.
  function refine(cameras, edges, f, root) {
    const n = cameras.length * 3 + 1;
    // Bound the cost of refining near-duplicate overlaps. Sample across
    // the match list so low-contrast parts of the image stay represented.
    const links = edges.map((e) => ({
      ...e,
      inliers:
        e.inliers.length <= 180
          ? e.inliers
          : Array.from({ length: 180 }, (_, i) => e.inliers[Math.floor((i * e.inliers.length) / 180)]),
    }));
    for (let iteration = 0; iteration < 24; iteration++) {
      const A = Array.from({ length: n }, () => new Float64Array(n));
      const B = new Float64Array(n);
      for (const { i, j, inliers } of links) {
        const a = cameras[i],
          b = cameras[j];
        for (const pair of inliers) {
          const pa = ray(pair.a, f),
            pb = ray(pair.b, f);
          const u = apply(a, pa),
            v = apply(b, pb);
          const du = pa[2],
            dv = pb[2];
          const df = u.map((x, k) => du * (a[3 * k + 2] - x * du) - dv * (b[3 * k + 2] - v[k] * dv));
          const d = [u[0] - v[0], u[1] - v[1], u[2] - v[2]];
          const weight = 1 / (1 + dot(d, d) * (f / (iteration < 5 ? 0.005 : 0.0018)) ** 2);
          const ids = [3 * i, 3 * i + 1, 3 * i + 2, 3 * j, 3 * j + 1, 3 * j + 2, n - 1];
          const jac = [
            [0, -u[2], u[1]],
            [u[2], 0, -u[0]],
            [-u[1], u[0], 0],
            [0, v[2], -v[1]],
            [-v[2], 0, v[0]],
            [v[1], -v[0], 0],
            df,
          ];
          for (let k = 0; k < 7; k++) {
            const row = A[ids[k]];
            B[ids[k]] -= weight * dot(jac[k], d);
            for (let l = 0; l < 7; l++) row[ids[l]] += weight * dot(jac[k], jac[l]);
          }
        }
      }
      for (let k = 0; k < n; k++) A[k][k] += Math.floor(k / 3) === root ? 1e8 : 1e-8;
      // A flat scan can push focal length to the upper bound. Optimizing
      // rotations for an impossible focal update would shift the entire seam.
      if (f === 40 || f === 0.32) {
        A[n - 1][n - 1] += 1e8;
        B[n - 1] = 0;
      }
      const step = solve(A, B);
      if (!step || hypot(...step) < 1e-7) break;
      const s = min(1, 0.18 / (abs(step[n - 1]) || 1));
      if (f > 0.32 && f < 40) f = max(0.32, min(40, f * Math.exp(s * step[n - 1])));
      for (let i = 0; i < cameras.length; i++)
        cameras[i] = mul(rotation(...step.slice(i * 3, i * 3 + 3).map((v) => v * s)), cameras[i]);
    }
    return f;
  }

  function level(cameras) {
    const axes = (k) => cameras.map((m) => [m[k], m[k + 3], m[k + 6]]);
    const average = (vs) => unit([0, 1, 2].map((k) => vs.reduce((s, v) => s + v[k], 0)));
    const down = average(axes(1)),
      centers = axes(2);
    let forward = average(centers);
    if (hypot(...forward) < 0.5) forward = [0, 0, 1];
    let right = unit(cross(down, forward)),
      vertical = unit(cross(forward, right));
    // Level either sweep axis. Wide grids must retain their second axis.
    const xs = centers.map((p) => dot(p, right)),
      ys = centers.map((p) => dot(p, vertical));
    const xx = xs.reduce((s, x) => s + x * x, 0),
      yy = ys.reduce((s, y) => s + y * y, 0);
    const xy = xs.reduce((s, x, i) => s + x * ys[i], 0);
    const tall = yy > xx;
    const major = max(xx, yy);
    const residual = min(xx, yy) - (xy * xy) / max(major, 1e-12);
    const multiRow = centers.length >= 3 && residual > 0.035 * major && residual > 1e-9;
    if (!multiRow && major > 1e-8) {
      const slope = tall ? -xy / yy : xy / xx;
      right = unit(right.map((x, i) => x + slope * vertical[i]));
      vertical = unit(cross(forward, right));
    }
    return {
      cameras: cameras.map((m) => mul([...right, ...vertical, ...forward], m)),
      vertical: tall,
      arrangement: multiRow ? 'Multi-row' : tall ? 'Vertical' : 'Horizontal',
    };
  }

  // A known capture layout only needs the 4-connected neighbors. An
  // unstructured set still checks all directions and permits any file order.
  function comparisons(count, grid) {
    const pairs = [];
    if (!grid) {
      for (let i = 0; i < count; i++) for (let j = i + 1; j < count; j++) pairs.push([i, j]);
      return pairs;
    }
    const cols = grid.columns;
    if (!Number.isInteger(cols) || cols < 1 || cols > count || count % cols)
      throw Error('Each row of a fixed grid needs the same number of photos.');
    const at = (r, c) => r * cols + (grid.snake && r % 2 ? cols - 1 - c : c);
    for (let r = 0; r < count / cols; r++)
      for (let c = 0; c < cols; c++) {
        if (c) pairs.push([at(r, c - 1), at(r, c)]);
        if (r) pairs.push([at(r - 1, c), at(r, c)]);
      }
    return pairs;
  }

  // Solve all overlap ratios together so the exposure is consistent where
  // different paths through a multi-row set meet. The regularizer anchors
  // the mean log gain at zero, preserving the set's overall brightness.
  function exposure(count, edges) {
    const a = Array.from({ length: count }, () => new Float64Array(count));
    const b = new Float64Array(count);
    for (const { i, j, inliers, score } of edges) {
      const diff = median(inliers.map(({ a, b }) => Math.log((a.light + 10) / (b.light + 10))));
      const weight = Math.min(120, score);
      a[i][i] += weight;
      a[j][j] += weight;
      a[i][j] -= weight;
      a[j][i] -= weight;
      b[i] -= weight * diff;
      b[j] += weight * diff;
    }
    for (let i = 0; i < count; i++) a[i][i] += 0.01;
    return Array.from(solve(a, b), (g) => max(0.58, min(1.7, Math.exp(g))));
  }

  function connect(frames, sets, progress, grid, cache = new Map()) {
    const edges = [],
      count = frames.length;
    const pairs = comparisons(count, grid);
    const group = Array.from({ length: count }, (_, i) => i);
    function link(i, j, exact) {
      // Switch grid layouts without recomputing overlapping pairs.
      if (i > j) [i, j] = [j, i];
      const key = 2 * (i * count + j) + Number(exact);
      if (!cache.has(key)) cache.set(key, fit(match(sets[i], sets[j], exact)));
      const pair = cache.get(key);
      if (!pair) return;
      edges.push({ i, j, ...pair });
      const prev = group[j];
      for (let k = 0; k < count; k++) if (group[k] === prev) group[k] = group[i];
    }
    for (let k = 0; k < pairs.length; k++) {
      progress('Matching photos', 0.25 + (0.62 * k) / pairs.length);
      link(...pairs[k], false);
    }
    // Recheck weak links using the full descriptors only when needed.
    if (group.some((id) => id !== group[0])) {
      for (let k = 0; k < pairs.length; k++) {
        const [i, j] = pairs[k];
        if (group[i] === group[j]) continue;
        progress('Checking weak overlaps', 0.87 + (0.08 * k) / pairs.length);
        link(i, j, true);
      }
    }
    if (!edges.length)
      throw Error('No reliable overlap found. Try photos with shared details and at least 30% overlap.');
    progress('Aligning cameras', 0.95);
    edges.sort((a, b) => b.score - a.score);
    const root = edges[0].i,
      cameras = Array(count).fill(null);
    // Strong camera pairs have more say than small corner overlaps.
    const sorted = [...edges].sort((a, b) => a.f - b.f);
    let half = edges.reduce((sum, e) => sum + e.score, 0) / 2;
    const f0 = sorted.find((e) => (half -= e.score) <= 0).f;
    cameras[root] = eye();
    for (let k = 1; k < count; k++) {
      const edge = edges.find((e) => !!cameras[e.i] !== !!cameras[e.j]);
      if (!edge) {
        const missing = cameras.flatMap((c, i) => (c ? [] : [frames[i].name || 'Photo ' + (i + 1)]));
        throw Error(
          'Could not connect ' +
            missing.join(', ') +
            '. Add a linking photo or remove the unmatched shots.'
        );
      }
      const { i, j, inliers } = edge;
      // Initialize every pair at the same focal length.
      const a = inliers[0],
        b = inliers.reduce((best, p) => {
          const dist = (q) => hypot(q.a.x - a.a.x, q.a.y - a.a.y);
          return dist(p) > dist(best) ? p : best;
        });
      const R = mul(transpose(basis(ray(a.a, f0), ray(b.a, f0))), basis(ray(a.b, f0), ray(b.b, f0)));
      if (cameras[i]) cameras[j] = mul(cameras[i], R);
      else cameras[i] = mul(cameras[j], transpose(R));
    }
    const focal = refine(cameras, edges, f0, root);
    const gains = exposure(count, edges);
    return {
      focal,
      ...level(cameras),
      gains,
      matches: edges.reduce((s, e) => s + e.inliers.length, 0),
    };
  }
  function align(frames, progress = () => {}, grid = null) {
    if (frames.length < 2) throw Error('Choose at least two overlapping photos.');
    const sets = frames.map((frame, i) => {
      progress('Finding details', (i / frames.length) * 0.25);
      return features(frame);
    });
    return connect(frames, sets, progress, grid);
  }
  function overlap(a, b) {
    return fit(match(a, b));
  }
  return { align, rotation, apply, mul, transpose, features, connect, comparisons, overlap };
}

if (typeof module !== 'undefined') module.exports = createAlignment;
