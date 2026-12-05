"use client";
import { useEffect, useId, useMemo, useRef, useState } from "react";
import {
  buildSankeyLayout,
  type SankeyLinkInput,
  type SankeyLinkLayout,
  type SankeyNodeInput,
  type SankeyNodeLayout,
} from "./sankey-model.ts";
import { cx } from "./shared.ts";
import { useElementWidth } from "./use-element-width.ts";
import { useReducedMotion } from "./use-motion.ts";

export type SankeyChartProps = {
  nodes: readonly SankeyNodeInput[];
  links: readonly SankeyLinkInput[];
  selectedNodeId?: string | null;
  onSelectNode?: (id: string | null) => void;
  height?: number;
  ariaLabel: string;
  emptyText?: string;
  className?: string;
};

function truncateLabel(text: string, maxChars: number): string {
  if (text.length <= maxChars) return text;
  if (maxChars <= 1) return text.slice(0, 1);
  return `${text.slice(0, maxChars - 1).trimEnd()}…`;
}

function traceChain(
  links: readonly SankeyLinkLayout[],
  upFrom: readonly string[],
  downFrom: readonly string[],
  seedLinkId?: string,
) {
  const nodes = new Set<string>([...upFrom, ...downFrom]);
  const linkIds = new Set<string>(seedLinkId ? [seedLinkId] : []);

  const upQueue = [...upFrom];
  const seenUp = new Set<string>(upFrom);
  while (upQueue.length > 0) {
    const cur = upQueue.shift()!;
    for (const link of links) {
      if (link.target === cur) {
        linkIds.add(link.id);
        nodes.add(link.source);
        if (!seenUp.has(link.source)) {
          seenUp.add(link.source);
          upQueue.push(link.source);
        }
      }
    }
  }

  const downQueue = [...downFrom];
  const seenDown = new Set<string>(downFrom);
  while (downQueue.length > 0) {
    const cur = downQueue.shift()!;
    for (const link of links) {
      if (link.source === cur) {
        linkIds.add(link.id);
        nodes.add(link.target);
        if (!seenDown.has(link.target)) {
          seenDown.add(link.target);
          downQueue.push(link.target);
        }
      }
    }
  }

  return { nodes, linkIds };
}

function labelPlacement(
  node: SankeyNodeLayout,
  layout: ReturnType<typeof buildSankeyLayout>,
  leftColIndex: number,
  colSize: number,
) {
  const isFirstCol = node.colIndex === 0;
  const isLastCol = node.colIndex === layout.columns - 1 && layout.columns > 1;
  const suffix = node.expandable && !node.expanded ? " ›" : "";

  if (isLastCol) {
    const maxChars = Math.max(12, Math.floor((layout.rightGutter - 14) / 6.5));
    const lx = node.x + node.w + 10;
    return {
      x: lx,
      titleY: node.labelY - 3,
      subY: node.labelY + 12,
      anchor: "start" as const,
      title: `${truncateLabel(node.label, maxChars)}${suffix}`,
      needsHalo: false,
      hitX: node.x - 6,
      hitY: Math.min(node.y, node.labelY - 18),
      hitW: Math.max(44, layout.width - (node.x - 6)),
      hitH: Math.max(36, Math.max(node.h, 34)),
    };
  }

  if (isFirstCol && (!layout.compact || colSize >= 3)) {
    const maxChars = Math.max(10, Math.floor((layout.leftGutter - 14) / 6.5));
    const lx = node.x - 10;
    return {
      x: lx,
      titleY: node.labelY - 3,
      subY: node.labelY + 12,
      anchor: "end" as const,
      title: `${truncateLabel(node.label, maxChars)}${suffix}`,
      needsHalo: false,
      hitX: 0,
      hitY: Math.min(node.y, node.labelY - 18),
      hitW: node.x + node.w + 8,
      hitH: Math.max(36, Math.max(node.h, 34)),
    };
  }

  if (isFirstCol && layout.compact) {
    const placeBelow = leftColIndex > 0;
    const titleY = placeBelow ? node.y + node.h + 15 : node.y - 22;
    const subY = titleY + 13;
    return {
      x: node.x,
      titleY,
      subY,
      anchor: "start" as const,
      title: `${truncateLabel(node.label, 24)}${suffix}`,
      needsHalo: false,
      hitX: Math.max(0, node.x - 6),
      hitY: Math.min(node.y, titleY - 12),
      hitW: Math.min(layout.width, 160),
      hitH: Math.max(38, node.h + 36),
    };
  }

  // Coluna intermediária com múltiplos nós (ex.: categorias antes do 2º nível).
  if (colSize > 1) {
    const lx = node.x - 10;
    return {
      x: lx,
      titleY: node.labelY - 3,
      subY: node.labelY + 12,
      anchor: "end" as const,
      title: `${truncateLabel(node.label, 17)}${suffix}`,
      needsHalo: true,
      hitX: Math.max(0, node.x - 120),
      hitY: Math.min(node.y, node.labelY - 18),
      hitW: 120 + node.w + 12,
      hitH: Math.max(36, Math.max(node.h, 34)),
    };
  }

  // Coluna intermediária de nó único: rótulo centralizado acima da barra.
  const titleY = node.y - 22;
  const subY = titleY + 13;
  return {
    x: node.x + node.w / 2,
    titleY,
    subY,
    anchor: "middle" as const,
    title: `${truncateLabel(node.label, 22)}${suffix}`,
    needsHalo: false,
    hitX: Math.max(0, node.x - 42),
    hitY: Math.max(0, titleY - 12),
    hitW: Math.max(84, node.w + 84),
    hitH: Math.max(38, node.h + 32),
  };
}

/**
 * Gráfico Sankey autoral, responsivo e interativo: traça fluxos entre colunas
 * (incluindo expansão de múltiplos níveis) com gradientes dos tokens do tema,
 * destaque da cadeia ao passar/tocar, rolagem horizontal em telas estreitas e
 * suporte completo a teclado. Sem acoplamento a domínio.
 */
export function SankeyChart({
  nodes,
  links,
  selectedNodeId = null,
  onSelectNode,
  height,
  ariaLabel,
  emptyText = "Sem dados para mostrar.",
  className,
}: SankeyChartProps) {
  const uid = useId().replace(/:/g, "");
  const [containerRef, width] = useElementWidth<HTMLDivElement>(720);
  const scrollRef = useRef<HTMLDivElement>(null);
  const reduced = useReducedMotion();
  const [hoveredNodeId, setHoveredNodeId] = useState<string | null>(null);
  const [hoveredLinkId, setHoveredLinkId] = useState<string | null>(null);
  const [focusedNodeId, setFocusedNodeId] = useState<string | null>(null);

  const distinctColumns = useMemo(
    () => new Set(nodes.map((n) => n.column)).size,
    [nodes],
  );
  const col0NodeCount = useMemo(() => {
    if (nodes.length === 0) return 0;
    const minCol = Math.min(...nodes.map((n) => n.column));
    return nodes.filter((n) => n.column === minCol).length;
  }, [nodes]);
  const minSvgWidth =
    distinctColumns >= 4 ? 680 : col0NodeCount >= 3 ? 580 : 0;
  const layoutWidth = Math.max(width, minSvgWidth);

  const layout = useMemo(
    () => buildSankeyLayout({ nodes, links, width: layoutWidth, height }),
    [nodes, links, layoutWidth, height],
  );

  const needsScroll = layout.width > width;

  useEffect(() => {
    if (layout.columns < 4 || !needsScroll) return;
    const el = scrollRef.current;
    if (!el) return;
    const targetLeft = Math.max(0, el.scrollWidth - el.clientWidth);
    if (targetLeft > 0) {
      el.scrollTo({
        left: targetLeft,
        behavior: reduced ? "auto" : "smooth",
      });
    }
  }, [layout.columns, needsScroll, layout.width, reduced]);

  if (layout.nodes.length === 0 || layout.links.length === 0) {
    return (
      <div
        ref={containerRef}
        className={cx(
          "rounded-xl border border-border bg-surface-2/40 px-4 py-6 text-center text-sm text-muted",
          className,
        )}
      >
        {emptyText}
      </div>
    );
  }

  const colCounts = new Map<number, number>();
  for (const n of layout.nodes) {
    colCounts.set(n.colIndex, (colCounts.get(n.colIndex) ?? 0) + 1);
  }

  const activeNodeId = hoveredNodeId ?? selectedNodeId ?? null;
  const activeLink = hoveredLinkId
    ? (layout.links.find((l) => l.id === hoveredLinkId) ?? null)
    : null;

  const chain = activeLink
    ? traceChain(layout.links, [activeLink.source], [activeLink.target], activeLink.id)
    : activeNodeId
      ? traceChain(layout.links, [activeNodeId], [activeNodeId])
      : null;

  let leftColCounter = 0;

  return (
    <div
      ref={containerRef}
      className={cx("w-full min-w-0 select-none", className)}
      onMouseLeave={() => {
        setHoveredNodeId(null);
        setHoveredLinkId(null);
      }}
    >
      <div
        ref={scrollRef}
        className="w-full overflow-x-auto overscroll-x-contain"
      >
        <svg
          width={layout.width}
          height={layout.height}
          viewBox={`0 0 ${layout.width} ${layout.height}`}
          role="group"
          aria-label={ariaLabel}
          className="block overflow-visible"
          style={{ minWidth: needsScroll ? `${layout.width}px` : undefined }}
          onClick={() => {
            if (selectedNodeId && onSelectNode) onSelectNode(null);
          }}
        >
          <defs>
            {layout.links.map((link, idx) => (
              <linearGradient
                key={link.id}
                id={`${uid}-link-${idx}`}
                gradientUnits="userSpaceOnUse"
                x1={link.x0}
                y1={0}
                x2={link.x1}
                y2={0}
              >
                <stop offset="0%" style={{ stopColor: link.sourceColor }} />
                <stop offset="100%" style={{ stopColor: link.targetColor }} />
              </linearGradient>
            ))}
          </defs>

          <g>
            {layout.links.map((link, idx) => {
              let opacity = 0.28;
              if (activeLink && chain) {
                opacity =
                  activeLink.id === link.id
                    ? 0.66
                    : chain.linkIds.has(link.id)
                      ? 0.38
                      : 0.08;
              } else if (activeNodeId && chain) {
                const isDirect =
                  link.source === activeNodeId || link.target === activeNodeId;
                opacity = isDirect
                  ? 0.64
                  : chain.linkIds.has(link.id)
                    ? 0.42
                    : 0.08;
              }

              return (
                <path
                  key={link.id}
                  d={link.path}
                  fill={`url(#${uid}-link-${idx})`}
                  fillOpacity={opacity}
                  className="cursor-pointer transition-[fill-opacity] duration-200 motion-reduce:transition-none"
                  onMouseEnter={() => {
                    setHoveredLinkId(link.id);
                    setHoveredNodeId(null);
                  }}
                  onMouseLeave={() =>
                    setHoveredLinkId((cur) => (cur === link.id ? null : cur))
                  }
                  onClick={(e) => {
                    e.stopPropagation();
                    if (!onSelectNode) return;
                    onSelectNode(link.target);
                  }}
                />
              );
            })}
          </g>

          <g>
            {layout.nodes.map((node) => {
              const leftIdx = node.colIndex === 0 ? leftColCounter++ : 0;
              const colSize = colCounts.get(node.colIndex) ?? 1;
              const label = labelPlacement(node, layout, leftIdx, colSize);
              const isSelected = selectedNodeId === node.id;
              const isFocused = focusedNodeId === node.id;
              const isExpanded = !!node.expanded;
              const nodeOpacity =
                !chain || chain.nodes.has(node.id) ? 1 : 0.36;

              const ariaParts = [node.label, node.valueLabel, node.metaLabel]
                .filter(Boolean)
                .join(" — ");
              const subText = [node.valueLabel, node.metaLabel]
                .filter(Boolean)
                .join(" · ");

              const haloStyle = label.needsHalo
                ? {
                    paintOrder: "stroke" as const,
                    stroke: "var(--ui-surface)",
                    strokeLinejoin: "round" as const,
                  }
                : undefined;

              return (
                <g
                  key={node.id}
                  role="button"
                  tabIndex={0}
                  aria-pressed={isSelected}
                  aria-expanded={node.expandable ? isExpanded : undefined}
                  aria-label={ariaParts}
                  className="cursor-pointer transition-opacity duration-200 focus:outline-none motion-reduce:transition-none"
                  style={{ opacity: nodeOpacity }}
                  onMouseEnter={() => {
                    setHoveredNodeId(node.id);
                    setHoveredLinkId(null);
                  }}
                  onMouseLeave={() =>
                    setHoveredNodeId((cur) => (cur === node.id ? null : cur))
                  }
                  onFocus={() => setFocusedNodeId(node.id)}
                  onBlur={() =>
                    setFocusedNodeId((cur) => (cur === node.id ? null : cur))
                  }
                  onClick={(e) => {
                    e.stopPropagation();
                    if (!onSelectNode) return;
                    onSelectNode(node.id);
                  }}
                  onKeyDown={(e) => {
                    if (e.key === "Enter" || e.key === " ") {
                      e.preventDefault();
                      e.stopPropagation();
                      if (!onSelectNode) return;
                      onSelectNode(node.id);
                    }
                  }}
                >
                  <rect
                    x={label.hitX}
                    y={label.hitY}
                    width={label.hitW}
                    height={label.hitH}
                    fill="transparent"
                  />

                  {(isSelected || isFocused) ? (
                    <rect
                      x={node.x - 3}
                      y={node.y - 3}
                      width={node.w + 6}
                      height={node.h + 6}
                      rx={6}
                      fill="none"
                      strokeWidth={2}
                      style={{ stroke: "var(--ui-accent)" }}
                    />
                  ) : isExpanded ? (
                    <rect
                      x={node.x - 2.5}
                      y={node.y - 2.5}
                      width={node.w + 5}
                      height={node.h + 5}
                      rx={5.5}
                      fill="none"
                      strokeWidth={1.5}
                      strokeOpacity={0.7}
                      style={{ stroke: "var(--ui-accent)" }}
                    />
                  ) : null}

                  <rect
                    x={node.x}
                    y={node.y}
                    width={node.w}
                    height={node.h}
                    rx={4}
                    style={{ fill: node.color }}
                  />

                  <text
                    x={label.x}
                    y={label.titleY}
                    textAnchor={label.anchor}
                    fontSize={layout.compact ? 11.5 : 12}
                    fontWeight={isSelected || isExpanded ? 700 : 600}
                    strokeWidth={label.needsHalo ? 4 : undefined}
                    style={{
                      fill: "var(--ui-ink)",
                      fontFamily: "var(--family-font-sans)",
                      ...haloStyle,
                    }}
                  >
                    {label.title}
                  </text>

                  {subText ? (
                    <text
                      x={label.x}
                      y={label.subY}
                      textAnchor={label.anchor}
                      fontSize={layout.compact ? 10.5 : 11}
                      fontWeight={500}
                      strokeWidth={label.needsHalo ? 3.5 : undefined}
                      style={{
                        fill: "var(--ui-muted)",
                        fontFamily: "var(--family-font-numeric)",
                        fontVariantNumeric: "tabular-nums",
                        ...haloStyle,
                      }}
                    >
                      {subText}
                    </text>
                  ) : null}
                </g>
              );
            })}
          </g>
        </svg>
      </div>
      {needsScroll && (
        <p className="m-0 mt-1 text-center text-[0.6875rem] text-muted">
          {layout.columns >= 4
            ? "← Deslize para ver o fluxo completo"
            : "Deslize para o lado para ver o fluxo completo →"}
        </p>
      )}
    </div>
  );
}
