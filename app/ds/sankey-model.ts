/**
 * Motor puro de layout para gráficos Sankey. Sem DOM, sem React, determinístico.
 * Calcula posições de colunas, alturas proporcionais, relaxamento de rótulos
 * sem colisão e caminhos Bezier cúbicos para os fluxos.
 */

export type SankeyNodeInput = {
  id: string;
  label: string;
  column: number;
  color: string;
  valueLabel?: string;
  metaLabel?: string;
  gapBefore?: number;
  expandable?: boolean;
  expanded?: boolean;
};

export type SankeyLinkInput = {
  id: string;
  source: string;
  target: string;
  value: number;
};

export type SankeyNodeLayout = SankeyNodeInput & {
  value: number;
  colIndex: number;
  x: number;
  y: number;
  w: number;
  h: number;
  labelY: number;
};

export type SankeyLinkLayout = SankeyLinkInput & {
  sourceCol: number;
  targetCol: number;
  x0: number;
  x1: number;
  sy0: number;
  sy1: number;
  ty0: number;
  ty1: number;
  thickness: number;
  path: string;
  sourceColor: string;
  targetColor: string;
};

export type SankeyLayoutResult = {
  width: number;
  height: number;
  compact: boolean;
  columns: number;
  nodes: SankeyNodeLayout[];
  links: SankeyLinkLayout[];
  leftGutter: number;
  rightGutter: number;
};

const round1 = (n: number): number => Math.round(n * 10) / 10;

function resolveLabelYs(
  nodes: readonly { y: number; h: number }[],
  minGap: number,
  minY: number,
  maxY: number,
): number[] {
  if (nodes.length === 0) return [];
  const ys = nodes.map((n) => n.y + n.h / 2);

  for (let i = 1; i < ys.length; i++) {
    if (ys[i]! < ys[i - 1]! + minGap) {
      ys[i] = ys[i - 1]! + minGap;
    }
  }

  const last = ys.length - 1;
  if (ys[last]! > maxY) {
    ys[last] = Math.max(minY, maxY);
    for (let i = last - 1; i >= 0; i--) {
      if (ys[i]! > ys[i + 1]! - minGap) {
        ys[i] = ys[i + 1]! - minGap;
      }
    }
  }

  if (ys[0]! < minY) {
    ys[0] = minY;
    for (let i = 1; i < ys.length; i++) {
      if (ys[i]! < ys[i - 1]! + minGap) {
        ys[i] = ys[i - 1]! + minGap;
      }
    }
  }

  return ys.map(round1);
}

export function buildSankeyLayout(args: {
  nodes: readonly SankeyNodeInput[];
  links: readonly SankeyLinkInput[];
  width: number;
  height?: number;
  nodeWidth?: number;
  nodePadding?: number;
  minNodeHeight?: number;
  compactBreakpoint?: number;
}): SankeyLayoutResult {
  const safeWidth = Number.isFinite(args.width) && args.width > 0 ? args.width : 720;
  const compact = safeWidth < (args.compactBreakpoint ?? 560);
  const nodeWidth = args.nodeWidth ?? (compact ? 10 : 12);
  const nodePadding = args.nodePadding ?? 12;
  const minNodeHeight = args.minNodeHeight ?? 8;

  const nodeInputMap = new Map(args.nodes.map((n) => [n.id, n]));

  const validLinks = args.links.filter(
    (l) =>
      Number.isFinite(l.value) &&
      l.value > 0 &&
      l.source !== l.target &&
      nodeInputMap.has(l.source) &&
      nodeInputMap.has(l.target),
  );

  const incomingSum = new Map<string, number>();
  const outgoingSum = new Map<string, number>();
  for (const link of validLinks) {
    outgoingSum.set(link.source, (outgoingSum.get(link.source) ?? 0) + link.value);
    incomingSum.set(link.target, (incomingSum.get(link.target) ?? 0) + link.value);
  }

  const drawableInputs = args.nodes.filter((n) => {
    const val = Math.max(incomingSum.get(n.id) ?? 0, outgoingSum.get(n.id) ?? 0);
    return val > 0;
  });

  if (drawableInputs.length === 0 || validLinks.length === 0) {
    return {
      width: round1(safeWidth),
      height: round1(args.height ?? 0),
      compact,
      columns: 0,
      nodes: [],
      links: [],
      leftGutter: 0,
      rightGutter: 0,
    };
  }

  const rawCols = [...new Set(drawableInputs.map((n) => n.column))].sort((a, b) => a - b);
  const colIndexByCol = new Map(rawCols.map((c, idx) => [c, idx]));
  const C = rawCols.length;

  const nodesByCol: SankeyNodeInput[][] = Array.from({ length: C }, () => []);
  for (const n of drawableInputs) {
    nodesByCol[colIndexByCol.get(n.column)!]!.push(n);
  }

  const topPad = C >= 3 || compact ? (compact ? 46 : 44) : 18;
  const col0Count = nodesByCol[0]!.length;
  const bottomPad = compact && col0Count === 2 ? 44 : 20;
  const leftGutter = compact
    ? col0Count >= 3
      ? Math.min(116, Math.max(92, Math.round(safeWidth * 0.28)))
      : 4
    : C >= 4
      ? Math.min(136, Math.max(110, Math.round(safeWidth * 0.14)))
      : Math.min(148, Math.max(116, Math.round(safeWidth * 0.17)));
  const rightGutter = compact
    ? Math.min(164, Math.max(126, Math.round(safeWidth * 0.42)))
    : C >= 4
      ? Math.min(206, Math.max(158, Math.round(safeWidth * 0.23)))
      : Math.min(204, Math.max(156, Math.round(safeWidth * 0.23)));

  const flowX0 = leftGutter;
  const flowX1 = Math.max(
    flowX0 + nodeWidth * Math.max(1, C),
    safeWidth - rightGutter - nodeWidth,
  );
  const colXs =
    C === 1
      ? [flowX0]
      : Array.from(
          { length: C },
          (_, ci) => flowX0 + (ci / (C - 1)) * (flowX1 - flowX0),
        );

  const colExtraGaps = (colNodes: readonly SankeyNodeInput[]) =>
    colNodes.reduce((sum, n, idx) => sum + (idx > 0 ? (n.gapBefore ?? 0) : 0), 0);
  const minRowPitch = compact ? 38 : 40;
  const maxColPitch = Math.max(
    200,
    ...nodesByCol.map(
      (colNodes) => colNodes.length * minRowPitch + colExtraGaps(colNodes),
    ),
  );
  const autoHeight = topPad + bottomPad + maxColPitch;
  const height = Math.max(args.height ?? 0, autoHeight);
  const usableH = Math.max(100, height - topPad - bottomPad);

  const valueOf = (id: string) =>
    Math.max(incomingSum.get(id) ?? 0, outgoingSum.get(id) ?? 0);

  const colGaps = (colNodes: readonly SankeyNodeInput[]) =>
    Math.max(0, colNodes.length - 1) * nodePadding + colExtraGaps(colNodes);

  let ky = Number.POSITIVE_INFINITY;
  for (const colNodes of nodesByCol) {
    const colSum = colNodes.reduce((s, n) => s + valueOf(n.id), 0);
    if (colSum <= 0) continue;
    const gaps = colGaps(colNodes);
    const candidate = Math.max(0.0001, (usableH - gaps) / colSum);
    if (candidate < ky) ky = candidate;
  }
  if (!Number.isFinite(ky)) ky = 1;

  const heightsByCol = nodesByCol.map((colNodes, ci) => {
    const gaps = colGaps(colNodes);
    const available = Math.max(colNodes.length, usableH - gaps);
    const colSum = colNodes.reduce((s, n) => s + valueOf(n.id), 0);
    let effKy = ky;
    if (
      C >= 4 &&
      ci === C - 1 &&
      colSum > 0 &&
      colSum * ky < Math.min(120, usableH * 0.45)
    ) {
      effKy = Math.min(
        ky * 3,
        Math.max(ky, (Math.min(140, usableH * 0.5) - gaps) / colSum),
      );
    }
    const raw = colNodes.map((n) => Math.max(minNodeHeight, valueOf(n.id) * effKy));
    const totalRaw = raw.reduce((s, h) => s + h, 0);
    if (totalRaw <= available) return raw;

    const minTotal = colNodes.length * minNodeHeight;
    if (available >= minTotal && totalRaw > minTotal) {
      const excessScale = (available - minTotal) / (totalRaw - minTotal);
      return raw.map((h) => minNodeHeight + (h - minNodeHeight) * excessScale);
    }
    const uniformScale = available / totalRaw;
    return raw.map((h) => h * uniformScale);
  });

  const laidOutByCol: SankeyNodeLayout[][] = Array.from({ length: C }, () => []);

  const placeColumn = (ci: number, startY: number) => {
    const colNodes = nodesByCol[ci]!;
    const hs = heightsByCol[ci]!;
    const x = round1(colXs[ci]!);
    let cursor = startY;
    for (let i = 0; i < colNodes.length; i++) {
      const n = colNodes[i]!;
      if (i > 0) cursor += nodePadding + (n.gapBefore ?? 0);
      const h = round1(hs[i]!);
      laidOutByCol[ci]!.push({
        ...n,
        value: valueOf(n.id),
        colIndex: ci,
        x,
        y: round1(cursor),
        w: round1(nodeWidth),
        h,
        labelY: round1(cursor + h / 2),
      });
      cursor += hs[i]!;
    }
  };

  const placeCenteredCol = (ci: number) => {
    const colNodes = nodesByCol[ci]!;
    const hs = heightsByCol[ci]!;
    const totalH = hs.reduce((s, h) => s + h, 0) + colGaps(colNodes);
    const startY = topPad + Math.max(0, (usableH - totalH) / 2);
    placeColumn(ci, startY);
  };

  const alignToConnectedCol = (ci: number, refCi: number, dir: "targets" | "sources") => {
    const colNodes = nodesByCol[ci]!;
    const hs = heightsByCol[ci]!;
    const totalH = hs.reduce((s, h) => s + h, 0) + colGaps(colNodes);
    const refMap = new Map(laidOutByCol[refCi]!.map((n) => [n.id, n]));
    const colNodeIds = new Set(colNodes.map((n) => n.id));
    let spanMin = Number.POSITIVE_INFINITY;
    let spanMax = Number.NEGATIVE_INFINITY;
    for (const link of validLinks) {
      const match =
        dir === "targets"
          ? colNodeIds.has(link.source)
            ? refMap.get(link.target)
            : undefined
          : colNodeIds.has(link.target)
            ? refMap.get(link.source)
            : undefined;
      if (match) {
        if (match.y < spanMin) spanMin = match.y;
        if (match.y + match.h > spanMax) spanMax = match.y + match.h;
      }
    }
    let startY = topPad + Math.max(0, (usableH - totalH) / 2);
    if (Number.isFinite(spanMin) && Number.isFinite(spanMax)) {
      startY = (spanMin + spanMax) / 2 - totalH / 2;
    }
    const maxStartY = topPad + Math.max(0, usableH - totalH);
    startY = Math.min(Math.max(startY, topPad), maxStartY);
    placeColumn(ci, startY);
  };

  placeCenteredCol(0);
  if (C >= 4) {
    placeCenteredCol(C - 2);
    for (let ci = C - 3; ci >= 1; ci--) {
      alignToConnectedCol(ci, ci + 1, "targets");
    }
    alignToConnectedCol(C - 1, C - 2, "sources");
  } else if (C > 1) {
    placeCenteredCol(C - 1);
    for (let ci = 1; ci < C - 1; ci++) {
      alignToConnectedCol(ci, C - 1, "targets");
    }
  }

  const minLabelGap = compact ? 32 : 34;
  const maxLabelY = height - 16;
  const minLabelY = Math.max(18, topPad - 4);

  if (C > 0) {
    const rightCol = laidOutByCol[C - 1]!;
    const rightYs = resolveLabelYs(rightCol, minLabelGap, minLabelY, maxLabelY);
    rightCol.forEach((n, i) => {
      n.labelY = rightYs[i]!;
    });
  }
  if (C > 1 && (!compact || col0Count >= 3)) {
    const leftCol = laidOutByCol[0]!;
    const leftYs = resolveLabelYs(leftCol, minLabelGap, minLabelY, maxLabelY);
    leftCol.forEach((n, i) => {
      n.labelY = leftYs[i]!;
    });
  }
  for (let ci = 1; ci < C - 1; ci++) {
    const midCol = laidOutByCol[ci]!;
    if (midCol.length > 1) {
      const midYs = resolveLabelYs(midCol, minLabelGap, minLabelY, maxLabelY);
      midCol.forEach((n, i) => {
        n.labelY = midYs[i]!;
      });
    }
  }

  const allNodes = laidOutByCol.flat();
  const nodeById = new Map(allNodes.map((n) => [n.id, n]));

  const indexedLinks = validLinks.map((link, idx) => ({
    link,
    idx,
    sourceNode: nodeById.get(link.source)!,
    targetNode: nodeById.get(link.target)!,
  }));

  const sySliceByIdx = new Map<number, { y0: number; y1: number }>();
  const tySliceByIdx = new Map<number, { y0: number; y1: number }>();

  for (const node of allNodes) {
    const outgoing = indexedLinks
      .filter((item) => item.link.source === node.id)
      .sort(
        (a, b) =>
          a.targetNode.colIndex - b.targetNode.colIndex ||
          a.targetNode.y - b.targetNode.y ||
          a.idx - b.idx,
      );
    const outSum = outgoing.reduce((s, item) => s + item.link.value, 0);
    if (outSum > 0) {
      let curY = node.y;
      outgoing.forEach((item, i) => {
        const isLast = i === outgoing.length - 1;
        const sliceH = isLast
          ? node.y + node.h - curY
          : (item.link.value / outSum) * node.h;
        const nextY = curY + Math.max(0, sliceH);
        sySliceByIdx.set(item.idx, { y0: curY, y1: nextY });
        curY = nextY;
      });
    }

    const incoming = indexedLinks
      .filter((item) => item.link.target === node.id)
      .sort(
        (a, b) =>
          a.sourceNode.colIndex - b.sourceNode.colIndex ||
          a.sourceNode.y - b.sourceNode.y ||
          a.idx - b.idx,
      );
    const inSum = incoming.reduce((s, item) => s + item.link.value, 0);
    if (inSum > 0) {
      let curY = node.y;
      incoming.forEach((item, i) => {
        const isLast = i === incoming.length - 1;
        const sliceH = isLast
          ? node.y + node.h - curY
          : (item.link.value / inSum) * node.h;
        const nextY = curY + Math.max(0, sliceH);
        tySliceByIdx.set(item.idx, { y0: curY, y1: nextY });
        curY = nextY;
      });
    }
  }

  const links: SankeyLinkLayout[] = indexedLinks.map(({ link, idx, sourceNode, targetNode }) => {
    const sy = sySliceByIdx.get(idx) ?? { y0: sourceNode.y, y1: sourceNode.y };
    const ty = tySliceByIdx.get(idx) ?? { y0: targetNode.y, y1: targetNode.y };
    const x0 = round1(sourceNode.x + sourceNode.w);
    const x1 = round1(targetNode.x);
    const mx = round1((x0 + x1) / 2);
    const sy0 = round1(sy.y0);
    const sy1 = round1(sy.y1);
    const ty0 = round1(ty.y0);
    const ty1 = round1(ty.y1);
    const path = `M ${x0},${sy0} C ${mx},${sy0} ${mx},${ty0} ${x1},${ty0} L ${x1},${ty1} C ${mx},${ty1} ${mx},${sy1} ${x0},${sy1} Z`;

    return {
      ...link,
      sourceCol: sourceNode.colIndex,
      targetCol: targetNode.colIndex,
      x0,
      x1,
      sy0,
      sy1,
      ty0,
      ty1,
      thickness: round1(Math.max(sy1 - sy0, ty1 - ty0)),
      path,
      sourceColor: sourceNode.color,
      targetColor: targetNode.color,
    };
  });

  return {
    width: round1(safeWidth),
    height: round1(height),
    compact,
    columns: C,
    nodes: allNodes,
    links,
    leftGutter: round1(leftGutter),
    rightGutter: round1(rightGutter),
  };
}
