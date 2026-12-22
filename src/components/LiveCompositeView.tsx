import React from 'react';
import type { SlotRect, TemplateConfig } from '../types/bot';

interface LiveCompositeViewProps {
  template: TemplateConfig;
  bannerSrc: string | null;
  avatarSrc: string | null;
  compositeDataUrl: string | null;
  hasAnimatedGif: boolean;
  alt?: string;
}

function slotStyle(slot: SlotRect, tplW: number, tplH: number): React.CSSProperties {
  return {
    left: `${(slot.x / tplW) * 100}%`,
    top: `${(slot.y / tplH) * 100}%`,
    width: `${(slot.width / tplW) * 100}%`,
    height: `${(slot.height / tplH) * 100}%`,
    borderRadius:
      slot.shape === 'circle'
        ? '9999px'
        : `${(slot.radius / Math.max(1, slot.width)) * 100}% / ${(slot.radius / Math.max(1, slot.height)) * 100}%`,
  };
}

/**
 * Renders the composite template. When either Banner or Avatar is an animated GIF,
 * uses live HTML layered playback clipped to exact pixel percentages behind/above the
 * transparent cutout template so GIFs animate smoothly at native frame rate.
 */
export const LiveCompositeView: React.FC<LiveCompositeViewProps> = ({
  template,
  bannerSrc,
  avatarSrc,
  compositeDataUrl,
  hasAnimatedGif,
  alt = 'معاينة قالب بوت برق',
}) => {
  if (!hasAnimatedGif && compositeDataUrl) {
    return (
      <img
        src={compositeDataUrl}
        alt={alt}
        referrerPolicy="no-referrer"
        draggable={false}
        className="w-full h-full object-contain block"
      />
    );
  }

  const isBelow = template.layerOrder === 'below';

  return (
    <div
      dir="ltr"
      className="relative w-full h-full overflow-hidden bg-black"
      style={{ aspectRatio: `${template.width} / ${template.height}` }}
    >
      {/* Template underneath if layerOrder === 'above' */}
      {!isBelow && (
        <img
          src={template.dataUrl}
          alt={alt}
          referrerPolicy="no-referrer"
          draggable={false}
          className="absolute inset-0 w-full h-full object-fill pointer-events-none select-none"
        />
      )}

      {/* Banner Layer (Static or Live Animated GIF) */}
      <div
        className="absolute overflow-hidden bg-[#16181D]"
        style={slotStyle(template.bannerSlot, template.width, template.height)}
      >
        {bannerSrc && (
          <img
            src={bannerSrc}
            alt="بنر برق"
            referrerPolicy="no-referrer"
            draggable={false}
            className="w-full h-full object-cover block"
          />
        )}
      </div>

      {/* Avatar Layer (Static or Live Animated GIF) */}
      <div
        className="absolute overflow-hidden bg-[#111214]"
        style={{
          ...slotStyle(template.avatarSlot, template.width, template.height),
          boxShadow:
            template.avatarSlot.borderWidth > 0
              ? `0 0 0 ${template.avatarSlot.borderWidth}px ${template.avatarSlot.borderColor}`
              : undefined,
        }}
      >
        {avatarSrc && (
          <img
            src={avatarSrc}
            alt="بروفايل برق"
            referrerPolicy="no-referrer"
            draggable={false}
            className="w-full h-full object-cover block"
          />
        )}
      </div>

      {/* Exact Cutout Template Overlay on top when layerOrder === 'below' */}
      {isBelow && (
        <img
          src={template.dataUrl}
          alt={alt}
          referrerPolicy="no-referrer"
          draggable={false}
          className="absolute inset-0 w-full h-full object-fill pointer-events-none select-none z-10"
        />
      )}
    </div>
  );
};
