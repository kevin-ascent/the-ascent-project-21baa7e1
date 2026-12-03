import { icons, Sparkles } from "lucide-react";
import type { ComponentProps } from "react";

function toPascal(name: string): string {
  return name
    .split(/[-_\s]+/)
    .filter(Boolean)
    .map((w) => w[0].toUpperCase() + w.slice(1).toLowerCase())
    .join("");
}

type Props = { name: string | null | undefined } & Omit<ComponentProps<typeof Sparkles>, "name">;

// Match the emoji's font size to the h-N class used for icons (h-4 → 1rem).
function emojiFontSize(className?: string): string | undefined {
  const m = className?.match(/(?:^|\s)h-(\d+(?:\.\d+)?)(?:\s|$)/);
  return m ? `${Number(m[1]) * 0.25}rem` : undefined;
}

export function FlowIcon({ name, className, ...props }: Props) {
  const trimmed = name?.trim() ?? "";
  if (trimmed) {
    const Icon = icons[toPascal(trimmed) as keyof typeof icons];
    if (Icon) return <Icon className={className} {...props} />;
    if (!/\p{L}/u.test(trimmed)) {
      return (
        <span
          aria-hidden="true"
          className={`inline-flex items-center justify-center leading-none ${className ?? ""}`}
          style={{ fontSize: emojiFontSize(className) }}
        >
          {trimmed}
        </span>
      );
    }
  }
  return <Sparkles className={className} {...props} />;
}
