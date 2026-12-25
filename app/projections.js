// Unit sphere, +Z forward, +Y down. Work along and across the sweep so a
// transverse projection is the same mapping with the two axes exchanged.
function createProjection(settings, vertical, fuller) {
  const { PI, abs, atan2, asin, sin, cos, sqrt, tan, hypot, min, max } = Math;
  const circle = settings.projection === 'circular';
  const kind = circle
    ? 'fisheye'
    : settings.projection === 'planet'
    ? 'stereographic'
    : settings.projection;
  const radial = ['planar', 'orthographic', 'stereographic', 'fisheye', 'equisolid', 'thoby'].includes(
    kind,
  );
  const panels = kind === 'biplane' || kind === 'triplane';
  const cube = kind === 'cubemap';
  // At zero the projection is equidistant. Optional radial compression
  // bends narrow sweeps without changing the center scale or angular coverage.
  const bend = 2 * ((settings.bend ?? 0) / 100) ** 2;
  const radius = (a) => a / sqrt(1 + bend * a * a);
  const fisheyeRadius = radius(circle ? PI / 2 : PI);
  const distance = (settings.panini ?? 100) / 100;
  const miller = (a) => Math.asinh(tan(0.8 * a)) / 0.8;
  // Spherical Albers, standard parallels 20 and 50 degrees north.
  const s1 = sin(PI / 9), s2 = sin(5 * PI / 18);
  const n = (s1 + s2) / 2, C = 1 + s1 * s2, rho0 = sqrt(C) / n;
  const wrap = !radial && !panels && !cube && !fuller && kind !== 'panini';
  const cylindrical = ['spherical', 'cylindrical', 'mercator', 'miller', 'lambert', 'architectural']
    .includes(kind);
  if (
    !cylindrical && !radial && !panels && !cube && !fuller &&
    !['panini', 'sinusoidal', 'albers', 'hammer'].includes(kind)
  ) {
    throw Error('Unknown projection.');
  }

  function geographic(lon, lat) {
    const t = tan(lat);
    switch (kind) {
      case 'spherical':
        return [lon, lat];
      case 'cylindrical':
        return [lon, t];
      case 'mercator':
        return [lon, Math.asinh(t)];
      case 'lambert':
        return [lon, sin(lat)];
      case 'miller':
        return [lon, miller(lat)];
      case 'architectural':
        return [lon, lat < 0 ? miller(lat) : sin(lat)];
      case 'sinusoidal':
        return [lon * cos(lat), lat];
      case 'hammer': {
        const k = sqrt(2 / (1 + cos(lat) * cos(lon / 2)));
        return [2 * k * cos(lat) * sin(lon / 2), k * sin(lat)];
      }
      case 'albers': {
        const rho = sqrt(C + 2 * n * sin(lat)) / n;
        return [rho * sin(n * lon), rho * cos(n * lon) - rho0];
      }
      case 'panini': {
        const c = cos(lon);
        if (distance + c < 0.04 || 1 + distance * c <= 0) {
          throw Error('Panini cannot show this angle. Change compression or choose Spherical.');
        }
        const k = (1 + distance) / (distance + c);
        return [k * sin(lon), k * t];
      }
      case 'biplane':
      case 'triplane': {
        const i = kind === 'biplane' ? (lon < 0 ? -1 : 1) : abs(lon) <= PI / 4 ? 0 : 2 * Math.sign(lon);
        const local = lon - i * PI / 4;
        if (cos(local) < 0.04) throw Error('View exceeds the outer panel. Try Cylindrical.');
        return [i + tan(local), t / cos(local)];
      }
    }
  }

  function project(x, y, z) {
    const u = vertical ? y : x, v = vertical ? x : y;
    if (!radial) return geographic(atan2(u, z), atan2(v, hypot(u, z)));
    const r = hypot(u, v), length = hypot(r, z);
    const theta = atan2(r, z);
    let k;
    switch (kind) {
      case 'planar':
      case 'orthographic':
        if (z < (kind === 'planar' ? 0.04 * length : 0)) {
          throw Error('This view extends past the horizon. Reduce tilt or choose Stereographic.');
        }
        k = kind === 'planar' ? 1 / z : 1 / length;
        break;
      case 'stereographic':
        if (z < -0.98 * length) throw Error('This view wraps behind the camera. Try Spherical.');
        k = 2 / (length + z);
        break;
      case 'fisheye':
        k = r ? radius(theta) / r : 0;
        break;
      case 'equisolid':
        k = r ? 2 * sin(theta / 2) / r : 0;
        break;
      case 'thoby':
        if (0.713 * theta > PI / 2) throw Error('Thoby exceeds its field of view. Try Fisheye.');
        k = r ? 1.47 * sin(0.713 * theta) / r : 0;
        break;
    }
    return [u * k, v * k];
  }

  // Horizontal cube cross. The back face continues the right-hand face.
  function cubeRay(x, y, out) {
    const col = Math.floor(x / 2), row = Math.floor(y / 2);
    const u = x - 2 * col - 1, v = y - 2 * row - 1;
    if (row === 1 && col >= 0 && col <= 3) {
      out[0] = col === 0 ? -1 : col === 1 ? u : col === 2 ? 1 : -u;
      out[1] = v;
      out[2] = col === 0 ? u : col === 1 ? 1 : col === 2 ? -u : -1;
    } else if (col === 1 && (row === 0 || row === 2)) {
      out[0] = u;
      out[1] = row - 1;
      out[2] = row === 0 ? v : -v;
    } else return false;
    return true;
  }

  // Cylindrical maps can reuse one meridian calculation per row or column.
  function meridian(v, out) {
    if (kind === 'cylindrical' || kind === 'mercator') {
      out[0] = 1;
      out[1] = kind === 'mercator' ? Math.sinh(v) : v;
      return true;
    }
    let lat = v;
    if (kind === 'miller' || (kind === 'architectural' && v < 0)) {
      lat = Math.atan(Math.sinh(0.8 * v)) / 0.8;
    } else if (kind === 'lambert' || kind === 'architectural') {
      if (abs(v) > 1) return false;
      out[0] = sqrt(1 - v * v);
      out[1] = v;
      return true;
    }
    if (abs(lat) > PI / 2 + 1e-10) return false;
    out[0] = cos(lat);
    out[1] = sin(lat);
    return true;
  }

  // One inverse for pixels and pointer drags. Rays need not have unit length.
  function ray(x, y, out) {
    if (cube) return cubeRay(x, y, out);
    let u = vertical ? y : x, v = vertical ? x : y, z;
    if (fuller) return fuller.ray(u, v, out);
    if (radial) {
      const d2 = u * u + v * v;
      if (kind === 'planar') z = 1;
      else if (kind === 'stereographic') z = 1 - d2 / 4;
      else if (kind === 'orthographic') {
        if (d2 > 1) return false;
        z = sqrt(1 - d2);
      } else {
        const r = sqrt(d2);
        if (r > (kind === 'fisheye' ? fisheyeRadius : kind === 'equisolid' ? 2 : 1.47)) return false;
        const a = kind === 'fisheye'
          ? r / sqrt(1 - bend * d2)
          : kind === 'equisolid'
          ? 2 * asin(r / 2)
          : asin(r / 1.47) / 0.713;
        const k = r ? sin(a) / r : 1;
        u *= k;
        v *= k;
        z = cos(a);
      }
    } else if (cylindrical) {
      if (abs(u) > PI + 1e-10 || !meridian(v, out)) return false;
      z = cos(u) * out[0];
      u = sin(u) * out[0];
      v = out[1];
    } else {
      let lon = u, lat;
      switch (kind) {
        case 'sinusoidal':
          lat = v;
          lon = u / cos(lat);
          break;
        case 'hammer': {
          if (u * u + 4 * v * v > 8 + 1e-12) return false;
          const k = sqrt(max(0, 1 - u * u / 16 - v * v / 4));
          lon = 2 * atan2(k * u, 4 * k * k - 2);
          lat = asin(max(-1, min(1, k * v)));
          break;
        }
        case 'albers': {
          const b = v + rho0;
          const s = (n * n * (u * u + b * b) - C) / (2 * n);
          if (abs(s) > 1 + 1e-12) return false;
          lat = asin(max(-1, min(1, s)));
          lon = atan2(u, b) / n;
          break;
        }
        case 'panini': {
          const a = atan2(u, distance + 1), s = distance * sin(a);
          if (abs(s) > 1) return false;
          lon = a + asin(s);
          v *= (distance + cos(lon)) / (distance + 1);
          break;
        }
        case 'biplane':
        case 'triplane': {
          const i = kind === 'biplane' ? (u < 0 ? -1 : 1) : abs(u) <= 1 ? 0 : 2 * Math.sign(u);
          const local = Math.atan(u - i);
          lon = local + i * PI / 4;
          v *= cos(local);
          break;
        }
      }
      if (abs(lon) > PI + 1e-10) return false;
      let radius = 1;
      if (lat !== undefined) {
        if (abs(lat) > PI / 2 + 1e-10) return false;
        radius = cos(lat);
        v = sin(lat);
      }
      u = sin(lon) * radius;
      z = cos(lon) * radius;
    }
    out[0] = vertical ? v : u;
    out[1] = vertical ? u : v;
    out[2] = z;
    return true;
  }
  function guides(plan) {
    if (fuller) return fuller.guides(plan);
    if (!cube) return;
    return [[0, 1], [1, 1], [2, 1], [3, 1], [1, 0], [1, 2]].map(([col, row]) =>
      [[0, 0], [1, 0], [1, 1], [0, 1]].map(([x, y]) => [
        ((2 * (col + x) - plan.left) * plan.width) / plan.sx,
        ((2 * (row + y) - plan.top) * plan.height) / plan.sy,
      ])
    );
  }
  return { project, geographic, ray, wrap, cube, radial, cylindrical, meridian, guides, fisheyeRadius };
}
if (typeof module !== 'undefined') module.exports = createProjection;
