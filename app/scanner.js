// Scan one directory at a time in natural filename order. Use the same
// feature matcher and camera fit as stitching, without solving or rendering
// a panorama for every proposed pair.
function createScanner(aligner, limit = 36) {
  const recent = [];
  const groups = new Set();
  let directory,
    duplicates = 0;
  const words = new Uint32Array(1 << 18);
  let stamp = 0;
  function candidates(features) {
    if (recent.length <= 8) return recent;
    // A shared descriptor fragment is a cheap hint, not evidence of overlap.
    // Always verify near neighbors and shortlist distant shots by these votes.
    stamp++;
    for (let k = 0; k < features.points.length * 8; k++) words[features.desc[k] & 0x3ffff] = stamp;
    const ranked = recent.slice(3).map((item) => {
      const f = item.features;
      let score = 0;
      for (let k = 0; k < f.points.length * 8; k++) if (words[f.desc[k] & 0x3ffff] === stamp) score++;
      return { item, score: score / Math.sqrt(f.points.length) };
    });
    ranked.sort((a, b) => b.score - a.score);
    return recent.slice(0, 3).concat(ranked.slice(0, 5).map((r) => r.item));
  }

  function add(index, path, features) {
    if (path !== directory) {
      recent.length = 0;
      directory = path;
    }
    if (features.points.length < 9) return false;
    const links = [];
    for (const item of candidates(features)) {
      const fit = aligner.overlap(features, item.features);
      if (!fit || fit.score < 6 || fit.inliers.length < 9) continue;
      const median = (axis) => {
        const offsets = fit.inliers.map(({ a, b }) => a[axis] - b[axis]).sort((a, b) => a - b);
        return offsets[offsets.length >> 1];
      };
      const dx = median('x'),
        dy = median('y');
      // Stationary bursts, exposure brackets and RAW + JPEG pairs do
      // not extend the panorama. Keep one copy in the working set.
      if (Math.hypot(dx, dy) < 0.045) {
        duplicates++;
        return false;
      }
      links.push({ item, dx, dy, score: fit.score });
    }
    const photo = { index };
    const group = { photos: [photo], axes: new Set() };
    // Merge previously separate runs when this shot bridges them. Relabel
    // only entries still in the bounded search window.
    for (const { item, dx, dy } of links.sort((a, b) => b.score - a.score)) {
      const other = item.group;
      if (other === group || group.photos.length + other.photos.length > limit) continue;
      group.photos.push(...other.photos);
      group.axes.add(Math.abs(dx) > Math.abs(dy) ? 'Horizontal' : 'Vertical');
      for (const axis of other.axes) group.axes.add(axis);
      groups.delete(other);
      for (const cached of recent) if (cached.group === other) cached.group = group;
    }
    if (group.photos.length > 1) groups.add(group);
    recent.unshift({ index, features, group });
    if (recent.length >= limit) recent.pop();
    return photo;
  }
  function results() {
    const found = Array.from(groups, (g) => {
      const photos = [...g.photos].sort((a, b) => a.index - b.index);
      return {
        indices: photos.map((p) => p.index),
        images: photos
          .slice(0, 6)
          .map((p) => p.image)
          .filter(Boolean),
        arrangement: g.axes.size > 1 ? 'Multi-row' : [...g.axes][0],
      };
    });
    return { duplicates, groups: found.sort((a, b) => a.indices[0] - b.indices[0]) };
  }
  return { add, results };
}
if (typeof module !== 'undefined') module.exports = createScanner;
