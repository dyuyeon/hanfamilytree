/**
 * Interactive SVG Family Tree Renderer
 *
 * Visual Rules:
 * - Male (M): Blue rounded square (#3B82F6 border, #EFF6FF fill)
 * - Female (F): Pink circle (#EC4899 border, #FDF2F8 fill)
 * - Deceased: Gray fill/border (#6B7280 / #E5E7EB), grayscale photo filter, "故" badge
 * - Face Photo: Clipped cleanly inside the square (male) or circle (female)
 */

import { computeFamilyLayout, LAYOUT, getSurname, getClanLabel } from './layout.js';

const SVG_NS = 'http://www.w3.org/2000/svg';

function svgEl(tag, attrs = {}) {
  const el = document.createElementNS(SVG_NS, tag);
  for (const [k, v] of Object.entries(attrs)) {
    el.setAttribute(k, String(v));
  }
  return el;
}

function estimateTextWidth(text, fontSize = 11.5) {
  let width = 0;
  for (const ch of String(text || '')) {
    if (/[가-힣ㄱ-ㅎㅏ-ㅣ]/.test(ch)) {
      width += fontSize * 0.96;
    } else if (ch === ' ' || ch === '/' || ch === '·') {
      width += fontSize * 0.38;
    } else {
      width += fontSize * 0.6;
    }
  }
  return width;
}

function splitKinshipLines(label) {
  const str = String(label || '');
  if (str.length <= 6) return [str];

  const prefixes = [
    '고종사촌',
    '이종사촌',
    '외사촌',
    '외삼촌',
    '외숙모',
    '외증조',
    '고모부',
    '이모부',
    '고모',
    '이모',
  ];
  for (const prefix of prefixes) {
    if (str.startsWith(prefix) && str.length - prefix.length >= 2) {
      return [prefix, str.slice(prefix.length)];
    }
  }

  const slashIdx = str.indexOf('/');
  if (slashIdx > 1 && str.length - slashIdx >= 2) {
    return [str.slice(0, slashIdx + 1), str.slice(slashIdx + 1)];
  }

  const mid = Math.ceil(str.length / 2);
  return [str.slice(0, mid), str.slice(mid)];
}

export class FamilyTreeRenderer {
  constructor(svgElement, { onSelectPerson, onSelectionChange, onOpenClan }) {
    this.svg = svgElement;
    this.onSelectPerson = onSelectPerson;
    this.onSelectionChange = onSelectionChange;
    this.onOpenClan = onOpenClan;

    this.transform = { x: 0, y: 0, scale: 1 };
    this.interactionMode = 'pan'; // 'pan' | 'select'
    this.isPanning = false;
    this.panStart = { x: 0, y: 0 };
    this.activeTouches = new Map(); // pointerId -> { x, y } for 2-finger pinch-to-zoom
    this.pinchStartDist = 0;
    this.pinchStartScale = 1;
    this.pinchStartTransform = { x: 0, y: 0 };
    this.pinchMid = { x: 0, y: 0 };
    this.isSelecting = false;
    this.selectStart = { x: 0, y: 0 };
    this.selectCurrent = { x: 0, y: 0 };
    this.didDragMarquee = false;
    this.lastMarqueeEndTime = 0;
    this.lastLayout = null;
    this.selectedIds = new Set();

    this.initSvgStructure();
    this.bindInteractions();
  }

  setInteractionMode(mode) {
    this.interactionMode = mode === 'select' ? 'select' : 'pan';
    this.svg.classList.toggle('select-mode', this.interactionMode === 'select');
  }

  initSvgStructure() {
    this.svg.innerHTML = '';

    const defs = svgEl('defs');

    // Subtle dot grid pattern
    const pattern = svgEl('pattern', {
      id: 'canvas-dots',
      width: 24,
      height: 24,
      patternUnits: 'userSpaceOnUse',
    });
    pattern.appendChild(
      svgEl('circle', { cx: 2, cy: 2, r: 1.15, fill: '#CBD5E1', opacity: '0.65' })
    );
    defs.appendChild(pattern);

    // Grayscale filter for deceased person's photo
    const grayFilter = svgEl('filter', { id: 'grayscale-filter' });
    grayFilter.appendChild(
      svgEl('feColorMatrix', { type: 'saturate', values: '0' })
    );
    defs.appendChild(grayFilter);

    // Soft drop shadow for nodes
    const shadow = svgEl('filter', {
      id: 'node-shadow',
      x: '-20%',
      y: '-20%',
      width: '140%',
      height: '140%',
    });
    shadow.appendChild(
      svgEl('feDropShadow', {
        dx: 0,
        dy: 4,
        stdDeviation: 5,
        'flood-color': '#0F172A',
        'flood-opacity': '0.09',
      })
    );
    defs.appendChild(shadow);

    this.clipDefs = svgEl('g', { id: 'dynamic-clips' });
    defs.appendChild(this.clipDefs);
    this.svg.appendChild(defs);

    // Background dot grid rect
    this.bgRect = svgEl('rect', {
      width: '100%',
      height: '100%',
      fill: 'url(#canvas-dots)',
      class: 'canvas-bg',
    });
    this.svg.appendChild(this.bgRect);

    // Pan/zoom viewport group
    this.viewport = svgEl('g', { class: 'viewport-group' });
    this.edgesLayer = svgEl('g', { class: 'edges-layer' });
    this.nodesLayer = svgEl('g', { class: 'nodes-layer' });
    this.viewport.appendChild(this.edgesLayer);
    this.viewport.appendChild(this.nodesLayer);
    this.svg.appendChild(this.viewport);

    // Marquee selection box overlay (in SVG screen coordinates)
    this.marqueeRect = svgEl('rect', {
      class: 'selection-marquee',
      x: 0,
      y: 0,
      width: 0,
      height: 0,
      rx: 6,
      ry: 6,
      fill: 'rgba(37, 99, 235, 0.12)',
      stroke: '#2563EB',
      'stroke-width': 1.5,
      'stroke-dasharray': '5 3',
      visibility: 'hidden',
      'pointer-events': 'none',
    });
    this.svg.appendChild(this.marqueeRect);
  }

  getNodesInScreenRect(x1, y1, x2, y2) {
    if (!this.lastLayout) return [];
    const minSX = Math.min(x1, x2);
    const maxSX = Math.max(x1, x2);
    const minSY = Math.min(y1, y2);
    const maxSY = Math.max(y1, y2);

    const { x: tx, y: ty, scale } = this.transform;
    const minWX = (minSX - tx) / scale;
    const maxWX = (maxSX - tx) / scale;
    const minWY = (minSY - ty) / scale;
    const maxWY = (maxSY - ty) / scale;

    const half = LAYOUT.NODE_SIZE / 2;
    const matched = [];
    for (const node of this.lastLayout.nodes) {
      const overlapsX = node.x + half >= minWX && node.x - half <= maxWX;
      const overlapsY = node.y + half >= minWY && node.y - half <= maxWY;
      if (overlapsX && overlapsY) {
        matched.push(node.person.id);
      }
    }
    return matched;
  }

  updateMarqueePreview(matchedIds) {
    const previewSet = new Set(matchedIds);
    const nodeEls = this.nodesLayer.querySelectorAll('.person-node');
    nodeEls.forEach((el) => {
      const id = el.getAttribute('data-id');
      el.classList.toggle('marquee-hover', previewSet.has(id));
    });
  }

  clearMarqueePreview() {
    const nodeEls = this.nodesLayer.querySelectorAll('.person-node.marquee-hover');
    nodeEls.forEach((el) => el.classList.remove('marquee-hover'));
  }

  bindInteractions() {
    const handlePointerMove = (e) => {
      if (e.pointerType === 'touch' && this.activeTouches.has(e.pointerId)) {
        this.activeTouches.set(e.pointerId, { x: e.clientX, y: e.clientY });
        if (this.activeTouches.size === 2) {
          e.preventDefault();
          const pts = Array.from(this.activeTouches.values());
          const dist = Math.hypot(pts[0].x - pts[1].x, pts[0].y - pts[1].y);
          if (this.pinchStartDist > 0) {
            const rect = this.svg.getBoundingClientRect();
            const currMidX = (pts[0].x + pts[1].x) / 2 - rect.left;
            const currMidY = (pts[0].y + pts[1].y) / 2 - rect.top;
            const nextScale = Math.min(2.5, Math.max(0.25, this.pinchStartScale * (dist / this.pinchStartDist)));
            const ratio = nextScale / this.pinchStartScale;
            this.transform.scale = nextScale;
            this.transform.x = currMidX - (this.pinchMid.x - this.pinchStartTransform.x) * ratio;
            this.transform.y = currMidY - (this.pinchMid.y - this.pinchStartTransform.y) * ratio;
            this.applyTransform();
          }
          return;
        }
      }

      if (this.isSelecting) {
        e.preventDefault();
        const rect = this.svg.getBoundingClientRect();
        const currX = e.clientX - rect.left;
        const currY = e.clientY - rect.top;
        this.selectCurrent = { x: currX, y: currY };

        const x = Math.min(this.selectStart.x, currX);
        const y = Math.min(this.selectStart.y, currY);
        const w = Math.abs(currX - this.selectStart.x);
        const h = Math.abs(currY - this.selectStart.y);

        if (w > 4 || h > 4) {
          this.didDragMarquee = true;
          this.marqueeRect.setAttribute('visibility', 'visible');
          this.marqueeRect.setAttribute('x', x);
          this.marqueeRect.setAttribute('y', y);
          this.marqueeRect.setAttribute('width', w);
          this.marqueeRect.setAttribute('height', h);

          const previewIds = this.getNodesInScreenRect(
            this.selectStart.x,
            this.selectStart.y,
            currX,
            currY
          );
          this.updateMarqueePreview(previewIds);
        }
        return;
      }

      if (!this.isPanning) return;
      this.transform.x = e.clientX - this.panStart.x;
      this.transform.y = e.clientY - this.panStart.y;
      this.applyTransform();
    };

    const handlePointerUp = (e) => {
      if (e && e.pointerType === 'touch') {
        this.activeTouches.delete(e.pointerId);
        if (this.activeTouches.size < 2) {
          this.pinchStartDist = 0;
        }
        if (this.activeTouches.size === 1) {
          // Seamlessly transition back to 1-finger pan with the remaining finger
          const remaining = Array.from(this.activeTouches.values())[0];
          this.isPanning = true;
          this.panStart = {
            x: remaining.x - this.transform.x,
            y: remaining.y - this.transform.y,
          };
          return;
        }
      }

      if (this.isSelecting) {
        this.isSelecting = false;
        this.marqueeRect.setAttribute('visibility', 'hidden');
        this.clearMarqueePreview();

        window.removeEventListener('pointermove', handlePointerMove);
        window.removeEventListener('pointerup', handlePointerUp);
        window.removeEventListener('pointercancel', handlePointerUp);

        if (this.didDragMarquee) {
          this.lastMarqueeEndTime = performance.now();
          const matched = this.getNodesInScreenRect(
            this.selectStart.x,
            this.selectStart.y,
            this.selectCurrent.x,
            this.selectCurrent.y
          );
          if (this.onSelectionChange) {
            this.onSelectionChange(matched);
          }
        }
        this.didDragMarquee = false;
        return;
      }

      if (this.isPanning) {
        this.isPanning = false;
        this.svg.classList.remove('panning');
        window.removeEventListener('pointermove', handlePointerMove);
        window.removeEventListener('pointerup', handlePointerUp);
        window.removeEventListener('pointercancel', handlePointerUp);
      }
    };

    this.svg.addEventListener('pointerdown', (e) => {
      if (e.button !== 0 && e.pointerType !== 'touch') return;
      if (e.target.closest('.spouse-home-btn')) return;

      // Track touch pointers for 2-finger pinch-to-zoom
      if (e.pointerType === 'touch') {
        this.activeTouches.set(e.pointerId, { x: e.clientX, y: e.clientY });
        if (this.activeTouches.size === 2) {
          e.preventDefault();
          this.isPanning = false;
          this.isSelecting = false;
          this.marqueeRect.setAttribute('visibility', 'hidden');
          const pts = Array.from(this.activeTouches.values());
          const rect = this.svg.getBoundingClientRect();
          this.pinchStartDist = Math.hypot(pts[0].x - pts[1].x, pts[0].y - pts[1].y);
          this.pinchStartScale = this.transform.scale;
          this.pinchStartTransform = { x: this.transform.x, y: this.transform.y };
          this.pinchMid = {
            x: (pts[0].x + pts[1].x) / 2 - rect.left,
            y: (pts[0].y + pts[1].y) / 2 - rect.top,
          };
          window.addEventListener('pointermove', handlePointerMove, { passive: false });
          window.addEventListener('pointerup', handlePointerUp);
          window.addEventListener('pointercancel', handlePointerUp);
          return;
        }
      }

      const hitNode = e.target.closest('.person-node');
      const useMarquee = this.interactionMode === 'select' || e.shiftKey;

      if (useMarquee) {
        e.preventDefault();
        const rect = this.svg.getBoundingClientRect();
        const startX = e.clientX - rect.left;
        const startY = e.clientY - rect.top;
        this.isSelecting = true;
        this.didDragMarquee = false;
        this.selectStart = { x: startX, y: startY };
        this.selectCurrent = { x: startX, y: startY };
        this.marqueeRect.setAttribute('x', startX);
        this.marqueeRect.setAttribute('y', startY);
        this.marqueeRect.setAttribute('width', 0);
        this.marqueeRect.setAttribute('height', 0);

        window.addEventListener('pointermove', handlePointerMove);
        window.addEventListener('pointerup', handlePointerUp);
        window.addEventListener('pointercancel', handlePointerUp);
        return;
      }

      // Only pan when dragging background or edges
      if (hitNode) return;
      e.preventDefault();
      this.isPanning = true;
      this.panStart = {
        x: e.clientX - this.transform.x,
        y: e.clientY - this.transform.y,
      };
      this.svg.classList.add('panning');
      window.addEventListener('pointermove', handlePointerMove);
      window.addEventListener('pointerup', handlePointerUp);
      window.addEventListener('pointercancel', handlePointerUp);
    });

    // Click on empty background deselects (unless a marquee drag just completed)
    this.bgRect.addEventListener('click', () => {
      if (performance.now() - this.lastMarqueeEndTime < 150) return;
      if (this.onSelectionChange) {
        this.onSelectionChange([]);
      } else if (this.onSelectPerson) {
        this.onSelectPerson(null);
      }
    });

    // Wheel zoom centered on cursor
    this.svg.addEventListener(
      'wheel',
      (e) => {
        e.preventDefault();
        const rect = this.svg.getBoundingClientRect();
        const cursorX = e.clientX - rect.left;
        const cursorY = e.clientY - rect.top;

        const zoomFactor = e.deltaY < 0 ? 1.1 : 0.9;
        const nextScale = Math.min(2.5, Math.max(0.25, this.transform.scale * zoomFactor));
        const ratio = nextScale / this.transform.scale;

        this.transform.x = cursorX - (cursorX - this.transform.x) * ratio;
        this.transform.y = cursorY - (cursorY - this.transform.y) * ratio;
        this.transform.scale = nextScale;
        this.applyTransform();
      },
      { passive: false }
    );
  }

  applyTransform() {
    const { x, y, scale } = this.transform;
    this.viewport.setAttribute('transform', `translate(${x}, ${y}) scale(${scale})`);
  }

  zoomBy(factor) {
    const rect = this.svg.getBoundingClientRect();
    const cx = rect.width / 2;
    const cy = rect.height / 2;
    const nextScale = Math.min(2.5, Math.max(0.25, this.transform.scale * factor));
    const ratio = nextScale / this.transform.scale;
    this.transform.x = cx - (cx - this.transform.x) * ratio;
    this.transform.y = cy - (cy - this.transform.y) * ratio;
    this.transform.scale = nextScale;
    this.applyTransform();
  }

  fitToView() {
    if (!this.lastLayout || this.lastLayout.nodes.length === 0) {
      this.transform = { x: 0, y: 0, scale: 1 };
      this.applyTransform();
      return;
    }

    const rect = this.svg.getBoundingClientRect();
    if (rect.width === 0 || rect.height === 0) return;

    const { minX, minY, maxX, maxY } = this.lastLayout.bounds;
    const contentW = Math.max(120, maxX - minX);
    const contentH = Math.max(120, maxY - minY);
    const pad = 64;

    const scaleX = (rect.width - pad * 2) / contentW;
    const scaleY = (rect.height - pad * 2) / contentH;
    const scale = Math.min(1.15, Math.max(0.3, Math.min(scaleX, scaleY)));

    const centerX = (minX + maxX) / 2;
    const centerY = (minY + maxY) / 2;

    this.transform.scale = scale;
    this.transform.x = rect.width / 2 - centerX * scale;
    this.transform.y = rect.height / 2 - centerY * scale;
    this.applyTransform();
  }

  render(people, selectedIds = [], layoutOptions = {}) {
    this.selectedIds = selectedIds instanceof Set
      ? selectedIds
      : new Set(Array.isArray(selectedIds) ? selectedIds : selectedIds ? [selectedIds] : []);
    this.kinshipMap = layoutOptions.kinshipMap || null;
    this.kinshipRootId = layoutOptions.kinshipRootId || null;
    this.canAccessClan = typeof layoutOptions.canAccessClan === 'function'
      ? layoutOptions.canAccessClan
      : () => true;
    this.hasSeparateClan = typeof layoutOptions.hasSeparateClan === 'function'
      ? layoutOptions.hasSeparateClan
      : () => true;
    const layout = computeFamilyLayout(people, layoutOptions);
    this.lastLayout = layout;

    this.edgesLayer.innerHTML = '';
    this.nodesLayer.innerHTML = '';
    this.clipDefs.innerHTML = '';

    // 1. Render parent-child connectors
    for (const conn of layout.familyConnectors) {
      const { stemX, stemStartY, railY, childTopY, childXs } = conn;
      const minChildX = Math.min(...childXs, stemX);
      const maxChildX = Math.max(...childXs, stemX);

      // Vertical stem from parent anchor to sibling rail
      this.edgesLayer.appendChild(
        svgEl('line', {
          x1: stemX,
          y1: stemStartY,
          x2: stemX,
          y2: railY,
          stroke: '#94A3B8',
          'stroke-width': 2,
          'stroke-linecap': 'round',
        })
      );

      // Horizontal sibling rail
      if (minChildX !== maxChildX) {
        this.edgesLayer.appendChild(
          svgEl('line', {
            x1: minChildX,
            y1: railY,
            x2: maxChildX,
            y2: railY,
            stroke: '#94A3B8',
            'stroke-width': 2,
            'stroke-linecap': 'round',
          })
        );
      }

      // Vertical drops to each child
      for (const cx of childXs) {
        this.edgesLayer.appendChild(
          svgEl('line', {
            x1: cx,
            y1: railY,
            x2: cx,
            y2: childTopY,
            stroke: '#94A3B8',
            'stroke-width': 2,
            'stroke-linecap': 'round',
          })
        );
      }
    }

    // 2. Render marriage bars
    for (const m of layout.marriageLines) {
      this.edgesLayer.appendChild(
        svgEl('line', {
          x1: m.x1,
          y1: m.y1,
          x2: m.x2,
          y2: m.y2,
          stroke: '#F472B6',
          'stroke-width': 2.5,
          'stroke-dasharray': '5 3',
        })
      );
      const mx = (m.x1 + m.x2) / 2;
      const my = (m.y1 + m.y2) / 2;
      this.edgesLayer.appendChild(
        svgEl('circle', {
          cx: mx,
          cy: my,
          r: 4.5,
          fill: '#FFFFFF',
          stroke: '#EC4899',
          'stroke-width': 2,
        })
      );
    }

    // 3. Render person nodes
    const size = LAYOUT.NODE_SIZE;
    const half = size / 2;

    for (const node of layout.nodes) {
      const { person, x, y } = node;
      const isSelected = this.selectedIds.has(person.id);
      const isMale = person.gender === 'M';
      const isDeceased = person.isDeceased;

      // Color palette based on gender & deceased state
      let strokeColor = isMale ? '#2563EB' : '#EC4899';
      let fillColor = isMale ? '#DBEAFE' : '#FCE7F3';
      let iconColor = isMale ? '#60A5FA' : '#F472B6';
      let nameColor = '#0F172A';

      if (isDeceased) {
        strokeColor = '#6B7280';
        fillColor = '#E5E7EB';
        iconColor = '#9CA3AF';
        nameColor = '#6B7280';
      }

      const g = svgEl('g', {
        class: `person-node${isSelected ? ' selected' : ''}${isDeceased ? ' deceased' : ''}`,
        transform: `translate(${x}, ${y})`,
        'data-id': person.id,
        style: 'cursor: pointer;',
      });

      // Selection halo
      if (isSelected) {
        if (isMale) {
          g.appendChild(
            svgEl('rect', {
              x: -half - 6,
              y: -half - 6,
              width: size + 12,
              height: size + 12,
              rx: 20,
              ry: 20,
              fill: 'none',
              stroke: isDeceased ? '#6B7280' : '#3B82F6',
              'stroke-width': 3,
              opacity: '0.45',
            })
          );
        } else {
          g.appendChild(
            svgEl('circle', {
              cx: 0,
              cy: 0,
              r: half + 6,
              fill: 'none',
              stroke: isDeceased ? '#6B7280' : '#EC4899',
              'stroke-width': 3,
              opacity: '0.45',
            })
          );
        }
      }

      // Base shape (filled background)
      if (isMale) {
        g.appendChild(
          svgEl('rect', {
            x: -half,
            y: -half,
            width: size,
            height: size,
            rx: 14,
            ry: 14,
            fill: fillColor,
            filter: 'url(#node-shadow)',
          })
        );
      } else {
        g.appendChild(
          svgEl('circle', {
            cx: 0,
            cy: 0,
            r: half,
            fill: fillColor,
            filter: 'url(#node-shadow)',
          })
        );
      }

      // Face photo OR silhouette avatar inside the shape
      if (person.photoDataUrl) {
        const clipId = `clip-${person.id}`;
        const clipPath = svgEl('clipPath', { id: clipId });
        if (isMale) {
          clipPath.appendChild(
            svgEl('rect', {
              x: -half + 2,
              y: -half + 2,
              width: size - 4,
              height: size - 4,
              rx: 12,
              ry: 12,
            })
          );
        } else {
          clipPath.appendChild(
            svgEl('circle', {
              cx: 0,
              cy: 0,
              r: half - 2,
            })
          );
        }
        this.clipDefs.appendChild(clipPath);

        const img = svgEl('image', {
          href: person.photoDataUrl,
          x: -half,
          y: -half,
          width: size,
          height: size,
          preserveAspectRatio: 'xMidYMid slice',
          'clip-path': `url(#${clipId})`,
        });
        if (isDeceased) {
          img.setAttribute('filter', 'url(#grayscale-filter)');
          img.setAttribute('opacity', '0.88');
        }
        g.appendChild(img);
      } else {
        // Clean minimalist avatar silhouette
        const avatarGroup = svgEl('g', { fill: iconColor, opacity: '0.85' });
        avatarGroup.appendChild(svgEl('circle', { cx: 0, cy: -10, r: 12 }));
        avatarGroup.appendChild(
          svgEl('path', {
            d: 'M -20 22 C -20 7, 20 7, 20 22 Z',
          })
        );
        g.appendChild(avatarGroup);
      }

      // Crisp border stroke on top of photo/fill so gender shape is always unmistakable
      if (isMale) {
        g.appendChild(
          svgEl('rect', {
            x: -half,
            y: -half,
            width: size,
            height: size,
            rx: 14,
            ry: 14,
            fill: 'none',
            stroke: strokeColor,
            'stroke-width': isSelected ? 4 : 3.2,
          })
        );
      } else {
        g.appendChild(
          svgEl('circle', {
            cx: 0,
            cy: 0,
            r: half,
            fill: 'none',
            stroke: strokeColor,
            'stroke-width': isSelected ? 4 : 3.2,
          })
        );
      }

      const isUnknownName = !(person.name || '').trim();

      // Deceased "故" badge (moves to top-left if unknown-name "?" badge is also shown at top-right)
      if (isDeceased) {
        const badgeX = isUnknownName ? -half + 8 : half - 8;
        const badgeG = svgEl('g', { transform: `translate(${badgeX}, ${-half + 8})` });
        badgeG.appendChild(
          svgEl('circle', {
            cx: 0,
            cy: 0,
            r: 11,
            fill: '#4B5563',
            stroke: '#FFFFFF',
            'stroke-width': 2,
          })
        );
        const badgeText = svgEl('text', {
          x: 0,
          y: 3.5,
          'text-anchor': 'middle',
          fill: '#FFFFFF',
          'font-size': 10,
          'font-weight': 700,
        });
        badgeText.textContent = '故';
        badgeG.appendChild(badgeText);
        g.appendChild(badgeG);
      }

      // Unknown name amber "?" badge at top-right corner (both Edit & View modes)
      if (isUnknownName) {
        const qBadge = svgEl('g', {
          class: 'unknown-name-badge',
          transform: `translate(${half - 8}, ${-half + 8})`,
        });
        const qTitle = svgEl('title');
        qTitle.textContent = '이름 미상';
        qBadge.appendChild(qTitle);
        qBadge.appendChild(
          svgEl('circle', {
            cx: 0,
            cy: 0,
            r: 11,
            fill: '#F59E0B',
            stroke: '#FFFFFF',
            'stroke-width': 2,
          })
        );
        const qText = svgEl('text', {
          x: 0,
          y: 4,
          'text-anchor': 'middle',
          fill: '#FFFFFF',
          'font-size': 12,
          'font-weight': 800,
        });
        qText.textContent = '?';
        qBadge.appendChild(qText);
        g.appendChild(qBadge);
      }

      // Name label below shape
      if (!isUnknownName) {
        const nameText = svgEl('text', {
          x: 0,
          y: half + 20,
          'text-anchor': 'middle',
          fill: nameColor,
          'font-size': 14,
          'font-weight': 700,
          class: 'node-name-label',
        });
        nameText.textContent = person.name;
        g.appendChild(nameText);
      }

      // Sub-label: In View mode with kinshipRootId, show [N촌 pill] + kinship title (wrapped cleanly without shrinking font)
      const kinshipEntry = this.kinshipMap ? this.kinshipMap.get(person.id) : null;
      if (kinshipEntry) {
        const isRootSelf = person.id === this.kinshipRootId;
        const kinshipY = isUnknownName ? half + 24 : half + 38;
        const chonLabel = kinshipEntry.chon || '기준';
        const callLabel = isRootSelf ? '나' : kinshipEntry.title;
        const callFontSize = isRootSelf ? 12 : 11.5;
        const lines = isRootSelf ? ['나'] : splitKinshipLines(callLabel);

        const pillW = Math.max(28, Math.ceil(estimateTextWidth(chonLabel, 10) + 12));
        const pillH = 17;
        const gap = 5;
        const line1W = estimateTextWidth(lines[0], callFontSize);
        const totalW = pillW + gap + line1W;
        const startX = -totalW / 2;

        const kGroup = svgEl('g', {
          class: 'node-kinship-group',
          transform: `translate(0, ${kinshipY})`,
        });

        if (kinshipEntry.alt) {
          const kTitle = svgEl('title');
          kTitle.textContent = `${chonLabel} · ${kinshipEntry.alt}`;
          kGroup.appendChild(kTitle);
        }

        kGroup.appendChild(
          svgEl('rect', {
            class: 'node-kinship-pill',
            x: startX,
            y: -pillH / 2 - 1,
            width: pillW,
            height: pillH,
            rx: pillH / 2,
            ry: pillH / 2,
            fill: isRootSelf ? '#2563EB' : '#F1F5F9',
            stroke: isRootSelf ? '#1D4ED8' : '#CBD5E1',
            'stroke-width': 1,
          })
        );

        const pillText = svgEl('text', {
          class: 'node-kinship-chon',
          x: startX + pillW / 2,
          y: 2.5,
          'text-anchor': 'middle',
          fill: isRootSelf ? '#FFFFFF' : '#475569',
          'font-size': 10,
          'font-weight': 700,
        });
        pillText.textContent = chonLabel;
        kGroup.appendChild(pillText);

        const kText = svgEl('text', {
          x: startX + pillW + gap,
          y: 2.8,
          'text-anchor': 'start',
          fill: isRootSelf ? '#2563EB' : '#475569',
          'font-size': callFontSize,
          'font-weight': isRootSelf ? 700 : 600,
          class: 'node-kinship-label',
        });
        kText.textContent = lines[0];
        kGroup.appendChild(kText);

        if (lines.length > 1) {
          const kText2 = svgEl('text', {
            x: 0,
            y: 17.8,
            'text-anchor': 'middle',
            fill: '#475569',
            'font-size': callFontSize,
            'font-weight': 600,
            class: 'node-kinship-label-line2',
          });
          kText2.textContent = lines[1];
          kGroup.appendChild(kText2);
        }

        g.appendChild(kGroup);
      } else {
        const years =
          person.birthYear || person.deathYear
            ? `${person.birthYear || ''}${person.isDeceased || person.deathYear ? ' ~ ' + (person.deathYear || '') : ''}`.trim()
            : '';
        const subStr = [person.note, years].filter(Boolean).join(' · ');

        if (subStr) {
          const subText = svgEl('text', {
            x: 0,
            y: isUnknownName ? half + 22 : half + 36,
            'text-anchor': 'middle',
            fill: isDeceased ? '#9CA3AF' : '#64748B',
            'font-size': 11,
            'font-weight': 500,
          });
          subText.textContent = subStr.length > 18 ? subStr.slice(0, 17) + '…' : subStr;
          g.appendChild(subText);
        }
      }

      // House button below spouses ONLY when they have a separate natal clan family tree
      if (node.isSpouseNode && this.hasSeparateClan(person.id)) {
        const isUnlocked = this.canAccessClan(person.id);
        const surname = isUnknownName ? '가문' : getSurname(person.name);
        const shortLabel = isUnknownName
          ? '가문'
          : /^[가-힣]+$/.test(surname)
            ? `${surname}씨`
            : surname.slice(0, 5);
        const btnW = Math.max(56, shortLabel.length * 10 + 28);
        const btnH = 22;
        const btnY = half + 65;

        const homeBtn = svgEl('g', {
          class: `spouse-home-btn${isUnlocked ? '' : ' locked'}`,
          transform: `translate(0, ${btnY})`,
          'data-clan-person-id': person.id,
          'data-clan-locked': isUnlocked ? 'false' : 'true',
          style: 'cursor: pointer;',
        });

        const titleEl = svgEl('title');
        titleEl.textContent = isUnlocked
          ? `${getClanLabel(person.name)} 가계도로 이동`
          : `${getClanLabel(person.name)} (잠금) · 클릭하여 관리자에게 열람 요청`;
        homeBtn.appendChild(titleEl);

        homeBtn.appendChild(
          svgEl('rect', {
            x: -btnW / 2,
            y: 0,
            width: btnW,
            height: btnH,
            rx: 11,
            ry: 11,
            fill: isUnlocked ? '#FFFFFF' : '#FFFBEB',
            stroke: isUnlocked ? '#CBD5E1' : '#F59E0B',
            'stroke-width': 1.25,
          })
        );

        const iconX = -btnW / 2 + 12;
        const iconY = btnH / 2;
        if (isUnlocked) {
          // Crisp minimalist house icon
          const houseIcon = svgEl('g', {
            transform: `translate(${iconX}, ${iconY})`,
            fill: 'none',
            stroke: '#475569',
            'stroke-width': 1.5,
            'stroke-linecap': 'round',
            'stroke-linejoin': 'round',
          });
          houseIcon.appendChild(svgEl('path', { d: 'M -5 0.5 L 0 -4.2 L 5 0.5' }));
          houseIcon.appendChild(svgEl('path', { d: 'M -3.5 -0.5 L -3.5 4.2 L 3.5 4.2 L 3.5 -0.5' }));
          homeBtn.appendChild(houseIcon);
        } else {
          // Crisp padlock icon for locked spouse clan
          const lockIcon = svgEl('g', {
            transform: `translate(${iconX}, ${iconY})`,
            fill: 'none',
            stroke: '#D97706',
            'stroke-width': 1.5,
            'stroke-linecap': 'round',
            'stroke-linejoin': 'round',
          });
          lockIcon.appendChild(svgEl('rect', { x: -3.8, y: -0.5, width: 7.6, height: 5.2, rx: 1.2 }));
          lockIcon.appendChild(svgEl('path', { d: 'M -2.2 -0.5 L -2.2 -2.6 A 2.2 2.2 0 0 1 2.2 -2.6 L 2.2 -0.5' }));
          homeBtn.appendChild(lockIcon);
        }

        const homeLabel = svgEl('text', {
          x: 7,
          y: btnH / 2 + 3.8,
          'text-anchor': 'middle',
          fill: isUnlocked ? '#334155' : '#B45309',
          'font-size': 10.5,
          'font-weight': 700,
        });
        homeLabel.textContent = shortLabel;
        homeBtn.appendChild(homeLabel);

        homeBtn.addEventListener('click', (e) => {
          e.stopPropagation();
          if (this.onOpenClan) this.onOpenClan(person.id);
        });

        g.appendChild(homeBtn);
      }

      g.addEventListener('click', (e) => {
        e.stopPropagation();
        if (performance.now() - this.lastMarqueeEndTime < 150) return;
        if ((e.metaKey || e.ctrlKey || e.shiftKey) && this.onSelectionChange) {
          const next = new Set(this.selectedIds);
          if (next.has(person.id)) next.delete(person.id);
          else next.add(person.id);
          this.onSelectionChange(Array.from(next));
          return;
        }
        if (this.onSelectPerson) this.onSelectPerson(person.id);
      });

      this.nodesLayer.appendChild(g);
    }

    this.applyTransform();
  }

  /**
   * Export current graph as a high-resolution PNG image
   */
  exportPng(filename = 'family_tree.png') {
    if (!this.lastLayout || this.lastLayout.nodes.length === 0) return;

    const { minX, minY, maxX, maxY } = this.lastLayout.bounds;
    const pad = 50;
    const width = Math.ceil(maxX - minX + pad * 2);
    const height = Math.ceil(maxY - minY + pad * 2);

    const clone = this.svg.cloneNode(true);
    clone.setAttribute('xmlns', SVG_NS);
    clone.setAttribute('width', width);
    clone.setAttribute('height', height);
    clone.setAttribute('viewBox', `${minX - pad} ${minY - pad} ${width} ${height}`);

    // Replace dotted bg with clean white background for exported image
    const bg = clone.querySelector('.canvas-bg');
    if (bg) {
      bg.setAttribute('x', minX - pad);
      bg.setAttribute('y', minY - pad);
      bg.setAttribute('width', width);
      bg.setAttribute('height', height);
      bg.setAttribute('fill', '#FFFFFF');
    }

    // Reset viewport transform in clone
    const vp = clone.querySelector('.viewport-group');
    if (vp) vp.removeAttribute('transform');

    const serializer = new XMLSerializer();
    const svgStr = serializer.serializeToString(clone);
    const svgBlob = new Blob([svgStr], { type: 'image/svg+xml;charset=utf-8' });
    const url = URL.createObjectURL(svgBlob);

    const img = new Image();
    img.onload = () => {
      const scale = 2;
      const canvas = document.createElement('canvas');
      canvas.width = width * scale;
      canvas.height = height * scale;
      const ctx = canvas.getContext('2d');
      ctx.fillStyle = '#FFFFFF';
      ctx.fillRect(0, 0, canvas.width, canvas.height);
      ctx.scale(scale, scale);
      ctx.drawImage(img, 0, 0);
      URL.revokeObjectURL(url);

      const pngUrl = canvas.toDataURL('image/png');
      const a = document.createElement('a');
      a.href = pngUrl;
      a.download = filename;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
    };
    img.src = url;
  }
}
