import { useContext, type CSSProperties } from 'react';
import { EdgeLabelRenderer, getStraightPath, useInternalNode, useStore, type InternalNode } from '@xyflow/react';
import { getEdgeParams } from './initialElements';
import { ARROW_INSET, ARROW_SIZE, labelPosition, shortenEnd, type ParallelSlot } from './edge-geometry';
import { MapViewContext } from '../pages/MapViewContext';
import { effectiveNodeScale } from '../pages/map-view-settings';
import { resolveTagStyle, type ExitTag } from '../pages/exit-tags';

// Size of a .map-edge-label (11px text, padding and border) in map units at node scale 1, plus a gap between neighbours.
// shortcut: width is estimated per character, measure the rendered labels if long names still touch.
const LABEL_CHAR_WIDTH = 6.5;
const LABEL_PADDING = 14;
const LABEL_HEIGHT = 18;
const LABEL_GAP = 4;

type EdgeData = { kind?: string; arrow?: boolean; slot?: ParallelSlot; tags?: ExitTag[] } | undefined;

/** Dash pattern of a tag rule that asks for a dashed exit. */
const DASH = '6 4';

// Only called after the measured size is checked, which TypeScript cannot see through the nested optional fields.
const measuredBox = (node: InternalNode) => ({ measured: { width: node.measured.width!, height: node.measured.height! }, internals: node.internals });

function FloatingEdge({ id, source, target, label, data, style }: {
  id: string;
  source: string;
  target: string;
  label?: unknown;
  data?: EdgeData;
  style?: CSSProperties;
}) {
  const settings = useContext(MapViewContext);
  // Only a fixed on-screen size depends on the zoom, so only then does zooming re-render the edge.
  const zoom = useStore(s => (settings.nodes.sizeMode === 'screen' ? s.transform[2] : 1));
  const sourceNode = useInternalNode(source);
  const targetNode = useInternalNode(target);

  if (
    !sourceNode || !targetNode ||
    !sourceNode.measured?.width || !sourceNode.measured?.height ||
    !targetNode.measured?.width || !targetNode.measured?.height
  ) {
    return null;
  }

  const srcPos = sourceNode.internals.positionAbsolute;
  const tgtPos = targetNode.internals.positionAbsolute;

  // Guard against both nodes at the same position (causes division by zero in getEdgeParams)
  if (srcPos.x === tgtPos.x && srcPos.y === tgtPos.y) {
    return null;
  }

  const scale = effectiveNodeScale(settings.nodes, zoom);
  const { sx, sy, tx, ty } = getEdgeParams(measuredBox(sourceNode), measuredBox(targetNode));

  if (!isFinite(sx) || !isFinite(sy) || !isFinite(tx) || !isFinite(ty)) {
    return null;
  }

  // An arrowed line stops inside its arrowhead, so a wide line does not show past the arrow's narrow tip.
  const arrowSize = ARROW_SIZE * settings.edges.arrow;
  const end = data?.arrow ? shortenEnd({ x: sx, y: sy }, { x: tx, y: ty }, (ARROW_INSET * arrowSize) / 20) : { x: tx, y: ty };
  const [edgePath] = getStraightPath({ sourceX: sx, sourceY: sy, targetX: end.x, targetY: end.y });
  // How the exit's tags make it look (colour, width, dash, opacity, a suffix after its name), see exit-tags.ts.
  const look = resolveTagStyle(settings.tagRules, data?.tags ?? []);
  const pathStyle: CSSProperties = {
    ...style,
    ...(look.color !== undefined && { stroke: look.color }),
    ...(look.width !== undefined && { strokeWidth: look.width }),
    ...(look.dash !== undefined && { strokeDasharray: look.dash ? DASH : 'none' }),
    ...(look.opacity !== undefined && { opacity: look.opacity }),
  };
  const name = typeof label === 'string' || typeof label === 'number' ? String(label) : '';
  const text = look.suffix ? `${name} ${look.suffix}`.trim() : name;
  const slot = data?.slot ?? { index: 0, count: 1, flip: false, chars: text.length };
  // The group's longest name, or this label if a tag suffix makes it longer.
  const chars = Math.max(slot.chars, text.length);
  const at = labelPosition({ x: sx, y: sy }, { x: tx, y: ty }, slot, {
    width: (chars * LABEL_CHAR_WIDTH + LABEL_PADDING + LABEL_GAP) * scale,
    height: (LABEL_HEIGHT + LABEL_GAP) * scale,
  });

  return (
    <>
      <path
        id={id}
        className={`react-flow__edge-path map-edge${data?.kind ? ` map-edge-${data.kind}` : ''}`}
        d={edgePath}
        style={pathStyle}
      />
      {/* Drawn in the label layer, not as an SVG marker, so it lies above every line, including the exit back. */}
      {data?.arrow && (
        <EdgeLabelRenderer>
          <svg
            className="map-edge-arrow"
            width={arrowSize}
            height={arrowSize}
            viewBox="-10 -10 20 20"
            aria-hidden="true"
            style={{
              position: 'absolute',
              transform: `translate(-50%, -50%) translate(${tx}px, ${ty}px) rotate(${Math.atan2(ty - sy, tx - sx)}rad)`,
              ...(look.opacity !== undefined && { opacity: look.opacity }),
            }}
          >
            <polyline
              style={{ stroke: look.color ?? 'var(--map-color-exit, #cccccc)', fill: look.color ?? 'var(--map-color-exit, #cccccc)', strokeWidth: 1 }}
              strokeLinecap="round" strokeLinejoin="round" points="-5,-4 0,0 -5,4 -5,-4"
            />
          </svg>
        </EdgeLabelRenderer>
      )}
      {text && (
        <EdgeLabelRenderer>
          <div
            className="map-edge-label"
            style={{
              position: 'absolute',
              transform: `translate(-50%, -50%) translate(${at.x}px, ${at.y}px) scale(var(--map-node-scale, 1))`,
              ...(look.opacity !== undefined && { opacity: look.opacity }),
            }}
          >
            {text}
          </div>
        </EdgeLabelRenderer>
      )}
    </>
  );
}

export default FloatingEdge;
