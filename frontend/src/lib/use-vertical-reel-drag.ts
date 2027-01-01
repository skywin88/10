"use client";

import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type PointerEvent as ReactPointerEvent,
} from "react";

const DRAG_ACTIVATION_PX = 8;
const DIRECTION_DOMINANCE = 1.15;
const SWITCH_DISTANCE_RATIO = 0.22;
const SWITCH_MIN_DISTANCE_PX = 72;
const SWITCH_VELOCITY_PX_MS = 0.45;
const EDGE_RUBBER_FACTOR = 0.22;
const SETTLE_MS = 260;
const SETTLE_FALLBACK_MS = 320;
const SETTLE_EASING = "cubic-bezier(0.32, 0.72, 0, 1)";
const LONG_PRESS_2X_MS = 350;
const SPEED_HOLD_MOVE_CANCEL_PX = 10;
const SPEED_LOCK_DRAG_PX = 60;

export interface SpeedHoldState {
  active: boolean;
  locked: boolean;
  hint: "hold" | "lock" | "unlock" | null;
}

const IDLE_SPEED_HOLD: SpeedHoldState = { active: false, locked: false, hint: null };

export interface UseVerticalReelDragOptions {
  /** Co clip ke tiep hay khong (false -> ap dung luc can rubber-band). */
  canNext: boolean;
  /** Co clip truoc do hay khong (false -> ap dung luc can rubber-band). */
  canPrev: boolean;
  /** Khoa cu chi khi dang mo drawer/binh luan. */
  disabled?: boolean;
  /** Bo qua cu chi khi nhan trung phan tu khop selector nay. */
  ignoreSelector?: string;
  /** Goi sau khi truot xong sang clip moi (chi doi video sau khi tha tay). */
  onNext: () => void;
  /** Goi sau khi truot xong ve clip truoc. */
  onPrev: () => void;
  /** Bat cu chi giu 50% phia tren man hinh de tua 2x + keo xuong khoa / keo len mo khoa (kieu TikTok). */
  enableSpeedHold2x?: boolean;
}

/**
 * Hook keo doc 1:1 kieu TikTok cho ca touch (mobile) va chuot (PC):
 * - Track phase: ghi thang transform len ref (0 re-render/frame, transition: none).
 * - Chi hien anh poster cho clip ke/truoc; khi tha tay du nguong moi chuyen video.
 * - Co luc can rubber-band o dau/cuoi danh sach va ho tro bat lai giua chuyen dong.
 */
export function useVerticalReelDrag({
  canNext,
  canPrev,
  disabled = false,
  ignoreSelector = "[data-reel-no-swipe]",
  onNext,
  onPrev,
  enableSpeedHold2x = false,
}: UseVerticalReelDragOptions) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const currentRef = useRef<HTMLDivElement | null>(null);
  const nextPreviewRef = useRef<HTMLDivElement | null>(null);
  const prevPreviewRef = useRef<HTMLDivElement | null>(null);

  const canNextRef = useRef(canNext);
  const canPrevRef = useRef(canPrev);
  const disabledRef = useRef(disabled);
  const onNextRef = useRef(onNext);
  const onPrevRef = useRef(onPrev);

  useEffect(() => {
    canNextRef.current = canNext;
    canPrevRef.current = canPrev;
    disabledRef.current = disabled;
    onNextRef.current = onNext;
    onPrevRef.current = onPrev;
  }, [canNext, canPrev, disabled, onNext, onPrev]);

  const settleTimerRef = useRef<number | null>(null);
  const settleCleanupRef = useRef<(() => void) | null>(null);
  const moveRafRef = useRef<number | null>(null);
  const pendingMoveRef = useRef<{ dy: number; height: number } | null>(null);
  const suppressClickRef = useRef(false);
  const swipeSettledRef = useRef(false);
  const [speedHold, setSpeedHold] = useState<SpeedHoldState>(IDLE_SPEED_HOLD);
  const speedTimerRef = useRef<number | null>(null);
  const speedActiveRef = useRef(false);
  const speedLockedRef = useRef(false);
  const speedPrevRateRef = useRef(1);
  const speedStartYRef = useRef(0);
  const speedHintRef = useRef<"hold" | "lock" | "unlock" | null>(null);
  const enableSpeedHoldRef = useRef(enableSpeedHold2x);

  useEffect(() => {
    enableSpeedHoldRef.current = enableSpeedHold2x;
  }, [enableSpeedHold2x]);

  const applyVideoRate = useCallback((rate: number) => {
    const video = containerRef.current?.querySelector("video");
    if (video && Math.abs(video.playbackRate - rate) > 0.01) {
      video.playbackRate = rate;
    }
  }, []);

  const clearSpeedTimer = useCallback(() => {
    if (speedTimerRef.current !== null) {
      window.clearTimeout(speedTimerRef.current);
      speedTimerRef.current = null;
    }
  }, []);

  const resetSpeedLock = useCallback(() => {
    clearSpeedTimer();
    speedActiveRef.current = false;
    speedLockedRef.current = false;
    speedHintRef.current = null;
    applyVideoRate(speedPrevRateRef.current || 1);
    setSpeedHold(IDLE_SPEED_HOLD);
  }, [applyVideoRate, clearSpeedTimer]);
  const dragRef = useRef<{
    pointerId: number | null;
    startX: number;
    startY: number;
    lastY: number;
    lastTime: number;
    velocityY: number;
    decided: boolean;
    dragging: boolean;
    dy: number;
    height: number;
    reducedMotion: boolean;
  }>({
    pointerId: null,
    startX: 0,
    startY: 0,
    lastY: 0,
    lastTime: 0,
    velocityY: 0,
    decided: false,
    dragging: false,
    dy: 0,
    height: 1,
    reducedMotion: false,
  });

  const applyLayerTransforms = useCallback((dy: number, height: number, animate: boolean) => {
    const transition = animate ? `transform ${SETTLE_MS}ms ${SETTLE_EASING}, opacity ${SETTLE_MS}ms ease` : "none";
    const h = Math.max(1, height);
    const progress = Math.min(1, Math.abs(dy) / h);

    const curr = currentRef.current;
    if (curr) {
      curr.style.transition = transition;
      curr.style.transform = `translate3d(0, ${dy}px, 0)`;
    }

    const next = nextPreviewRef.current;
    if (next) {
      next.style.transition = transition;
      if (dy < 0 && canNextRef.current) {
        next.style.opacity = String(0.65 + progress * 0.35);
        next.style.transform = `translate3d(0, ${h + dy}px, 0) scale(${0.97 + progress * 0.03})`;
      } else {
        next.style.opacity = "0";
        next.style.transform = `translate3d(0, ${h}px, 0)`;
      }
    }

    const prev = prevPreviewRef.current;
    if (prev) {
      prev.style.transition = transition;
      if (dy > 0 && canPrevRef.current) {
        prev.style.opacity = String(0.65 + progress * 0.35);
        prev.style.transform = `translate3d(0, ${-h + dy}px, 0) scale(${0.97 + progress * 0.03})`;
      } else {
        prev.style.opacity = "0";
        prev.style.transform = `translate3d(0, ${-h}px, 0)`;
      }
    }
  }, []);

  const cancelPendingMove = useCallback(() => {
    if (moveRafRef.current !== null) {
      window.cancelAnimationFrame(moveRafRef.current);
      moveRafRef.current = null;
    }
    pendingMoveRef.current = null;
  }, []);

  const clearSettleTimer = useCallback(() => {
    if (settleTimerRef.current !== null) {
      window.clearTimeout(settleTimerRef.current);
      settleTimerRef.current = null;
    }
    if (settleCleanupRef.current) {
      settleCleanupRef.current();
      settleCleanupRef.current = null;
    }
  }, []);

  // Lang nghe transitionend tren currentRef kem timer du phong 320ms.
  const scheduleSettle = useCallback(
    (onComplete: () => void) => {
      clearSettleTimer();
      let settled = false;
      const curr = currentRef.current;

      const finish = () => {
        if (settled) return;
        settled = true;
        clearSettleTimer();
        onComplete();
      };

      if (curr) {
        const handleTransitionEnd = (event: TransitionEvent) => {
          if (event.target !== curr || event.propertyName !== "transform") return;
          finish();
        };
        curr.addEventListener("transitionend", handleTransitionEnd);
        settleCleanupRef.current = () => {
          curr.removeEventListener("transitionend", handleTransitionEnd);
        };
      }

      settleTimerRef.current = window.setTimeout(finish, SETTLE_FALLBACK_MS);
    },
    [clearSettleTimer],
  );

  const resetInstant = useCallback(() => {
    cancelPendingMove();
    clearSettleTimer();
    const h = containerRef.current?.clientHeight || 600;
    const curr = currentRef.current;
    const next = nextPreviewRef.current;
    const prev = prevPreviewRef.current;
    if (curr) {
      delete curr.dataset.swipeSettled;
      curr.style.transition = "none";
      curr.style.transform = "translate3d(0, 0, 0)";
    }
    if (next) {
      next.style.transition = "none";
      next.style.opacity = "0";
      next.style.transform = `translate3d(0, ${h}px, 0)`;
    }
    if (prev) {
      prev.style.transition = "none";
      prev.style.opacity = "0";
      prev.style.transform = `translate3d(0, ${-h}px, 0)`;
    }
  }, [cancelPendingMove, clearSettleTimer]);

  useEffect(() => {
    return () => {
      cancelPendingMove();
      clearSettleTimer();
      clearSpeedTimer();
    };
  }, [cancelPendingMove, clearSettleTimer, clearSpeedTimer]);

  const onPointerDown = useCallback(
    (event: ReactPointerEvent<HTMLDivElement>) => {
      if (disabledRef.current) return;
      // Chuot PC: chi nhan nut trai.
      if (event.pointerType === "mouse" && event.button !== 0) return;
      if (dragRef.current.pointerId !== null) return;

      const target = event.target as HTMLElement | null;
      if (
        target &&
        (target.closest(ignoreSelector) ||
          target.tagName === "INPUT" ||
          target.tagName === "TEXTAREA" ||
          target.tagName === "SELECT" ||
          target.isContentEditable)
      ) {
        return;
      }

      // Neu cham lai giua luc dang settle -> dung timer de bat lai 1:1 ngay lap tuc.
      cancelPendingMove();
      clearSettleTimer();
      clearSpeedTimer();
      suppressClickRef.current = false;

      // Khoi tao giu tua 2x neu cham o 50% phia tren khung video
      if (enableSpeedHoldRef.current) {
        const container = containerRef.current;
        const rect = container?.getBoundingClientRect();
        const inUpperHalf = rect ? event.clientY - rect.top <= rect.height * 0.5 : false;
        if (inUpperHalf || speedLockedRef.current) {
          speedStartYRef.current = event.clientY;
          speedTimerRef.current = window.setTimeout(() => {
            speedTimerRef.current = null;
            if (dragRef.current.dragging) return;
            const video = containerRef.current?.querySelector("video");
            if (!speedLockedRef.current && video) {
              speedPrevRateRef.current = video.playbackRate > 0 && video.playbackRate !== 2 ? video.playbackRate : 1;
            }
            speedActiveRef.current = true;
            suppressClickRef.current = true;
            const hint = speedLockedRef.current ? "unlock" : "hold";
            speedHintRef.current = hint;
            applyVideoRate(2);
            if (typeof navigator !== "undefined" && typeof navigator.vibrate === "function") {
              navigator.vibrate(12);
            }
            setSpeedHold({ active: true, locked: speedLockedRef.current, hint });
          }, LONG_PRESS_2X_MS);
        }
      }

      const height = containerRef.current?.clientHeight || window.innerHeight || 640;
      const now = performance.now();
      dragRef.current = {
        pointerId: event.pointerId,
        startX: event.clientX,
        startY: event.clientY,
        lastY: event.clientY,
        lastTime: now,
        velocityY: 0,
        decided: false,
        dragging: false,
        dy: 0,
        height,
        reducedMotion:
          typeof window !== "undefined" &&
          window.matchMedia("(prefers-reduced-motion: reduce)").matches,
      };
    },
    [applyVideoRate, cancelPendingMove, clearSettleTimer, clearSpeedTimer, ignoreSelector],
  );

  const onPointerMove = useCallback(
    (event: ReactPointerEvent<HTMLDivElement>) => {
      const st = dragRef.current;
      if (st.pointerId !== event.pointerId) return;

      const rawDx = event.clientX - st.startX;
      const rawDy = event.clientY - st.startY;

      if (speedActiveRef.current) {
        const holdDy = event.clientY - speedStartYRef.current;
        if (!speedLockedRef.current && holdDy >= SPEED_LOCK_DRAG_PX) {
          speedLockedRef.current = true;
          speedHintRef.current = "lock";
          setSpeedHold({ active: true, locked: true, hint: "lock" });
        } else if (speedLockedRef.current && holdDy <= -SPEED_LOCK_DRAG_PX) {
          speedLockedRef.current = false;
          speedHintRef.current = "unlock";
          applyVideoRate(speedPrevRateRef.current || 1);
          setSpeedHold({ active: true, locked: false, hint: "unlock" });
        }
        return;
      }

      if (Math.abs(rawDx) >= SPEED_HOLD_MOVE_CANCEL_PX || Math.abs(rawDy) >= SPEED_HOLD_MOVE_CANCEL_PX) {
        clearSpeedTimer();
      }

      if (!st.decided) {
        if (Math.abs(rawDx) < DRAG_ACTIVATION_PX && Math.abs(rawDy) < DRAG_ACTIVATION_PX) {
          return;
        }
        st.decided = true;
        if (Math.abs(rawDy) > Math.abs(rawDx) * DIRECTION_DOMINANCE) {
          st.dragging = true;
          suppressClickRef.current = true;
          try {
            event.currentTarget.setPointerCapture(event.pointerId);
          } catch {
            // Mot so trinh duyet mobile khong ho tro capture sau pointerdown.
          }
          if (currentRef.current) currentRef.current.dataset.dragging = "true";
        } else {
          st.pointerId = null;
          return;
        }
      }

      if (!st.dragging) return;

      const now = performance.now();
      const dt = Math.max(1, now - st.lastTime);
      const instantV = (event.clientY - st.lastY) / dt;
      st.velocityY = st.velocityY * 0.4 + instantV * 0.6;
      st.lastY = event.clientY;
      st.lastTime = now;

      let dy = rawDy;
      if ((rawDy < 0 && !canNextRef.current) || (rawDy > 0 && !canPrevRef.current)) {
        dy = rawDy * EDGE_RUBBER_FACTOR;
      }
      st.dy = dy;
      pendingMoveRef.current = { dy, height: st.height };
      if (moveRafRef.current === null) {
        moveRafRef.current = window.requestAnimationFrame(() => {
          moveRafRef.current = null;
          const pending = pendingMoveRef.current;
          pendingMoveRef.current = null;
          if (!pending) return;
          applyLayerTransforms(pending.dy, pending.height, false);
        });
      }
    },
    [applyLayerTransforms, applyVideoRate, clearSpeedTimer],
  );

  const finishDrag = useCallback(
    (event: ReactPointerEvent<HTMLDivElement>, cancelled: boolean) => {
      const st = dragRef.current;
      if (st.pointerId !== event.pointerId) return;
      st.pointerId = null;

      clearSpeedTimer();
      if (speedActiveRef.current) {
        speedActiveRef.current = false;
        if (!speedLockedRef.current) {
          applyVideoRate(speedPrevRateRef.current || 1);
          speedHintRef.current = null;
          setSpeedHold(IDLE_SPEED_HOLD);
        } else {
          speedHintRef.current = "lock";
          setSpeedHold({ active: false, locked: true, hint: "lock" });
        }
        return;
      }

      if (currentRef.current) {
        delete currentRef.current.dataset.dragging;
      }
      try {
        if (event.currentTarget.hasPointerCapture(event.pointerId)) {
          event.currentTarget.releasePointerCapture(event.pointerId);
        }
      } catch {
        // Bo qua neu capture da duoc giai phong.
      }

      if (!st.dragging) return;
      st.dragging = false;
      cancelPendingMove();

      const threshold = Math.max(SWITCH_MIN_DISTANCE_PX, st.height * SWITCH_DISTANCE_RATIO);
      const absDy = Math.abs(st.dy);
      const absV = Math.abs(st.velocityY);
      const goNextSlide =
        !cancelled &&
        canNextRef.current &&
        st.dy < 0 &&
        (absDy >= threshold || (st.velocityY < -SWITCH_VELOCITY_PX_MS && absDy >= 28));
      const goPrevSlide =
        !cancelled &&
        canPrevRef.current &&
        st.dy > 0 &&
        (absDy >= threshold || (st.velocityY > SWITCH_VELOCITY_PX_MS && absDy >= 28));

      const shouldAnimate = !st.reducedMotion && (absDy > 2 || absV > 0.05);

      if (goNextSlide) {
        swipeSettledRef.current = true;
        if (currentRef.current) currentRef.current.dataset.swipeSettled = "true";
        if (!shouldAnimate) {
          onNextRef.current();
          resetInstant();
          return;
        }
        applyLayerTransforms(-st.height, st.height, true);
        scheduleSettle(() => {
          onNextRef.current();
          requestAnimationFrame(() => resetInstant());
        });
        return;
      }

      if (goPrevSlide) {
        swipeSettledRef.current = true;
        if (currentRef.current) currentRef.current.dataset.swipeSettled = "true";
        if (!shouldAnimate) {
          onPrevRef.current();
          resetInstant();
          return;
        }
        applyLayerTransforms(st.height, st.height, true);
        scheduleSettle(() => {
          onPrevRef.current();
          requestAnimationFrame(() => resetInstant());
        });
        return;
      }

      applyLayerTransforms(0, st.height, shouldAnimate);
      if (shouldAnimate) {
        scheduleSettle(() => {
          resetInstant();
        });
      } else {
        resetInstant();
      }
    },
    [applyLayerTransforms, applyVideoRate, cancelPendingMove, clearSpeedTimer, resetInstant, scheduleSettle],
  );

  const onPointerUp = useCallback(
    (event: ReactPointerEvent<HTMLDivElement>) => finishDrag(event, false),
    [finishDrag],
  );

  const onPointerCancel = useCallback(
    (event: ReactPointerEvent<HTMLDivElement>) => finishDrag(event, true),
    [finishDrag],
  );

  const consumeSuppressedClick = useCallback(() => {
    if (!suppressClickRef.current) return false;
    suppressClickRef.current = false;
    return true;
  }, []);

  const consumeSwipeSettled = useCallback(() => {
    if (!swipeSettledRef.current) return false;
    swipeSettledRef.current = false;
    return true;
  }, []);

  return {
    containerRef,
    currentRef,
    nextPreviewRef,
    prevPreviewRef,
    speedHold,
    resetSpeedLock,
    resetInstant,
    consumeSuppressedClick,
    consumeSwipeSettled,
    dragHandlers: {
      onPointerDown,
      onPointerMove,
      onPointerUp,
      onPointerCancel,
    },
  };
}
