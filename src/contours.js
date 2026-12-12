export function traceContours(values, columns, rows) {
  let maximum = -Infinity;
  for (const value of values) maximum = Math.max(maximum, value);
  const contours = [];
  const horizontalEdges = (columns - 1) * rows;

  for (let level = 10; level <= maximum; level += 10) {
    const nodes = new Map();
    function connect(a, b) {
      for (const [from, to] of [[a, b], [b, a]]) {
        if (!nodes.has(from.id)) nodes.set(from.id, { point: from.point, neighbors: [] });
        nodes.get(from.id).neighbors.push(to.id);
      }
    }
    function intersection(id, x1, y1, value1, x2, y2, value2) {
      const t = (level - value1) / (value2 - value1);
      return { id, point: { x: x1 + (x2 - x1) * t, y: y1 + (y2 - y1) * t } };
    }
    for (let y = 0; y < rows - 1; y++) {
      for (let x = 0; x < columns - 1; x++) {
        const topLeft = values[y * columns + x];
        const topRight = values[y * columns + x + 1];
        const bottomLeft = values[(y + 1) * columns + x];
        const bottomRight = values[(y + 1) * columns + x + 1];
        const edges = [];
        if ((topLeft >= level) !== (topRight >= level)) {
          edges[0] = intersection(y * (columns - 1) + x, x, y, topLeft, x + 1, y, topRight);
        }
        if ((topRight >= level) !== (bottomRight >= level)) {
          edges[1] = intersection(horizontalEdges + y * columns + x + 1, x + 1, y, topRight, x + 1, y + 1, bottomRight);
        }
        if ((bottomLeft >= level) !== (bottomRight >= level)) {
          edges[2] = intersection((y + 1) * (columns - 1) + x, x, y + 1, bottomLeft, x + 1, y + 1, bottomRight);
        }
        if ((topLeft >= level) !== (bottomLeft >= level)) {
          edges[3] = intersection(horizontalEdges + y * columns + x, x, y, topLeft, x, y + 1, bottomLeft);
        }
        const crossings = edges.filter(Boolean);
        if (crossings.length === 2) {
          connect(crossings[0], crossings[1]);
        } else if (crossings.length === 4) {
          // Resolve saddle cells using the bilinear surface.
          const determinant = (topLeft - level) * (bottomRight - level) - (topRight - level) * (bottomLeft - level);
          if (determinant >= 0) {
            connect(edges[0], edges[1]);
            connect(edges[2], edges[3]);
          } else {
            connect(edges[0], edges[3]);
            connect(edges[1], edges[2]);
          }
        }
      }
    }

    const visited = new Set();
    function trace(start) {
      const points = [];
      let previous = null;
      let current = start;
      let closed = false;
      while (!visited.has(current)) {
        const node = nodes.get(current);
        visited.add(current);
        points.push(node.point);
        const next = node.neighbors.find(id => id !== previous);
        if (next === undefined) break;
        if (next === start) {
          closed = true;
          break;
        }
        previous = current;
        current = next;
      }
      contours.push({ level, points, closed });
    }
    for (const [id, node] of nodes) {
      if (node.neighbors.length === 1 && !visited.has(id)) trace(id);
    }
    for (const id of nodes.keys()) if (!visited.has(id)) trace(id);
  }
  return contours;
}

export function drawContourPaths(context, contours, scale) {
  context.beginPath();
  for (const { points, closed } of contours) {
    if (points.length < 2) continue;
    if (closed) {
      const last = points[points.length - 1];
      context.moveTo((last.x + points[0].x) * scale / 2, (last.y + points[0].y) * scale / 2);
      for (let i = 0; i < points.length; i++) {
        const point = points[i];
        const next = points[(i + 1) % points.length];
        context.quadraticCurveTo(point.x * scale, point.y * scale, (point.x + next.x) * scale / 2, (point.y + next.y) * scale / 2);
      }
      context.closePath();
    } else {
      context.moveTo(points[0].x * scale, points[0].y * scale);
      for (let i = 1; i < points.length - 1; i++) {
        const point = points[i];
        const next = points[i + 1];
        context.quadraticCurveTo(point.x * scale, point.y * scale, (point.x + next.x) * scale / 2, (point.y + next.y) * scale / 2);
      }
      const last = points[points.length - 1];
      context.lineTo(last.x * scale, last.y * scale);
    }
  }
  context.stroke();
}

export function drawMapContours(context, contours, scale) {
  context.lineWidth = 2;
  drawContourPaths(context, contours.filter(contour => contour.level % 50 !== 0), scale);
  context.lineWidth = 3;
  drawContourPaths(context, contours.filter(contour => contour.level % 50 === 0), scale);
}

export function contourHandlePoints(contour, spacing) {
  const { points, closed } = contour;
  const segments = [];
  let length = 0;
  const count = closed ? points.length : points.length - 1;
  for (let i = 0; i < count; i++) {
    const start = points[i], end = points[(i + 1) % points.length];
    const size = Math.hypot(end.x - start.x, end.y - start.y);
    if (size === 0) continue;
    segments.push({ start, end, size });
    length += size;
  }
  if (!segments.length) return [];
  const handles = Math.max(closed ? 3 : 2, Math.ceil(length / spacing));
  const result = [];
  let index = 0, offset = 0;
  for (let i = 0; i < handles; i++) {
    const distance = (i + (closed ? 0 : 0.5)) * length / handles;
    while (index < segments.length - 1 && offset + segments[index].size < distance) {
      offset += segments[index++].size;
    }
    const { start, end, size } = segments[index];
    const t = (distance - offset) / size;
    result.push({ x: start.x + (end.x - start.x) * t, y: start.y + (end.y - start.y) * t });
  }
  return result;
}
