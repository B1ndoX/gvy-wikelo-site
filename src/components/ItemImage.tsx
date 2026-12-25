import { Box } from "lucide-react";
import { useState } from "react";

type Props = {
  src: string | null | undefined;
  alt: string;
  className?: string;
  onImageError?: (src: string) => void;
  onNaturalSize?: (width: number, height: number) => void;
};

export function ItemImage({ src, alt, className = "", onNaturalSize, onImageError }: Props) {
  const [failedSrc, setFailedSrc] = useState<string>();
  if (!src || src === failedSrc) {
    return (
      <span className={`image-placeholder ${className}`} role="img" aria-label={`${alt} 暂无图片`}>
        <Box aria-hidden="true" />
        <small>暂无可靠实图</small>
      </span>
    );
  }
  return (
    <img
      className={className}
      src={src}
      alt={alt}
      loading="lazy"
      onLoad={(event) => onNaturalSize?.(event.currentTarget.naturalWidth, event.currentTarget.naturalHeight)}
      onError={() => (onImageError ?? setFailedSrc)(src)}
    />
  );
}
