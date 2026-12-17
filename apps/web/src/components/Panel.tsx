import { useContext, useId, useRef, type ReactNode } from "react";
import { useResizable } from "../hooks/useResizable.ts";
import { CardContext } from "./cardContext.ts";
import { cx, focusRing } from "./ui.tsx";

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
  const bodyId = useId();
  // In the right column a panel is a card: it can be collapsed and moved.
  const card = useContext(CardContext);
  const collapsed = card?.collapsed ?? false;
  const content = padded ? <div className={cx("p-3.5", bodyClassName)}>{children}</div> : children;
  return (
    <section className="relative rounded-[10px] border border-line bg-surface" aria-labelledby={id}>
      <div
        data-card-header
        className={cx(
          "flex flex-wrap items-center justify-between gap-2.5 rounded-t-[10px] bg-surface px-3.5 pt-3 pb-2.5",
          !collapsed && "border-b border-line",
        )}
      >
        <div className="flex items-center gap-1">
          {card && (
            <button
              type="button"
              {...card.gripProps}
              className={cx(
                "-ml-1.5 flex h-6 w-4 cursor-grab touch-none items-center justify-center rounded text-muted hover:text-ink active:cursor-grabbing",
                focusRing,
              )}
            >
              <GripIcon />
            </button>
          )}
          <h2 id={id} className="text-xs font-bold tracking-[.09em] text-ink-2 uppercase">
            {card ? (
              <button
                type="button"
                aria-expanded={!collapsed}
                aria-controls={bodyId}
                title={collapsed ? "Show" : "Hide"}
                className={cx(
                  "inline-flex items-center gap-1.5 rounded uppercase hover:text-ink",
                  focusRing,
                )}
                onClick={card.toggle}
              >
                <svg
                  viewBox="0 0 10 10"
                  className={cx("size-2.5 transition-transform", collapsed && "-rotate-90")}
                  aria-hidden="true"
                >
                  <path
                    d="M2,3.5 L5,6.5 L8,3.5"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth={1.8}
                    strokeLinecap="round"
                    strokeLinejoin="round"
                  />
                </svg>
                {title}
              </button>
            ) : (
              title
            )}
          </h2>
        </div>
        {!collapsed && aside}
      </div>
      {/* Hidden rather than unmounted, so a collapsed card keeps its state (the map's view). */}
      <div id={bodyId} hidden={collapsed}>
        {resizeId ? (
          <ResizableBody id={resizeId} title={title}>
            {content}
          </ResizableBody>
        ) : (
          content
        )}
      </div>
    </section>
  );
}

function GripIcon() {
  return (
    <svg viewBox="0 0 6 10" className="h-2.5 w-1.5" aria-hidden="true">
      {[1, 5, 9].flatMap((y) =>
        [1, 5].map((x) => <circle key={`${x},${y}`} cx={x} cy={y} r={1} fill="currentColor" />),
      )}
    </svg>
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
