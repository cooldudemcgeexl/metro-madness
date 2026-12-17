import { useId, useRef, type ReactNode } from "react";
import { useResizable } from "../hooks/useResizable.ts";
import { cx } from "./ui.tsx";

interface PanelProps {
  title: string;
  /** Right side of the header: a note or buttons. */
  aside?: ReactNode;
  /** Wrap children in the padded body. Set false for edge-to-edge content. */
  padded?: boolean;
  bodyClassName?: string;
  /**
   * Let the user drag the bottom edge to set the body's height, saved under this id. A sized
   * body scrolls; it sets data-sized so content can fill it instead
   * (`group-data-[sized]/panel:h-full`).
   */
  resizeId?: string;
  children: ReactNode;
}

const MIN_BODY = 80;
const MAX_BODY = 2400;

export function Panel({
  title,
  aside,
  padded = true,
  bodyClassName,
  resizeId,
  children,
}: PanelProps) {
  const id = useId();
  const content = padded ? <div className={cx("p-3.5", bodyClassName)}>{children}</div> : children;
  return (
    <section className="relative rounded-[10px] border border-line bg-surface" aria-labelledby={id}>
      <div className="flex flex-wrap items-center justify-between gap-2.5 border-b border-line px-3.5 pt-3 pb-2.5">
        <h2 id={id} className="text-xs font-bold tracking-[.09em] text-ink-2 uppercase">
          {title}
        </h2>
        {aside}
      </div>
      {resizeId ? (
        <ResizableBody id={resizeId} title={title}>
          {content}
        </ResizableBody>
      ) : (
        content
      )}
    </section>
  );
}

function ResizableBody({
  id,
  title,
  children,
}: {
  id: string;
  title: string;
  children: ReactNode;
}) {
  const bodyRef = useRef<HTMLDivElement>(null);
  const { size, handleProps, dragging } = useResizable({
    id: `panel:${id}`,
    axis: "y",
    min: MIN_BODY,
    max: () => MAX_BODY,
    target: bodyRef,
  });
  const sized = size !== null;
  return (
    <>
      <div
        ref={bodyRef}
        data-sized={sized || undefined}
        className={cx("group/panel", sized && "overflow-auto")}
        style={sized ? { height: size } : undefined}
      >
        {children}
      </div>
      {/* Straddles the bottom border so it is easy to grab without taking room from the body. */}
      <div
        {...handleProps}
        aria-label={`Resize ${title}`}
        title="Drag to resize · double-click to reset"
        className={cx(
          "group/grip absolute inset-x-0 -bottom-1.5 z-10 flex h-3 cursor-row-resize touch-none items-center justify-center rounded-full outline-none",
          dragging && "select-none",
        )}
      >
        <span
          className={cx(
            "h-1 w-10 rounded-full bg-line transition-colors group-hover/grip:bg-accent group-focus-visible/grip:bg-accent",
            dragging && "bg-accent",
          )}
        />
      </div>
    </>
  );
}
