"use client";

import { useId } from "react";
import { AppModal, ModalSection } from "@/components/ui/AppModal";
import { Button } from "@/components/ui/kit";

export type ConfirmModalProps = {
  open: boolean;
  onClose: () => void;
  /** Called before `onClose` — close the modal from the parent if you need to keep it open while saving. */
  onConfirm: () => void;
  title: string;
  description: React.ReactNode;
  confirmLabel?: string;
  cancelLabel?: string;
  variant?: "danger" | "default";
  confirmDisabled?: boolean;
};

export function ConfirmModal({
  open,
  onClose,
  onConfirm,
  title,
  description,
  confirmLabel = "Confirm",
  cancelLabel = "Cancel",
  variant = "default",
  confirmDisabled = false,
}: ConfirmModalProps) {
  const titleId = useId();
  const descId = useId();

  return (
    <AppModal open={open} onClose={onClose} size="sm" titleId={titleId} describedById={descId}>
      <ModalSection className="flex flex-col gap-3 px-6 pb-2 pt-6">
        <h2 id={titleId} className="text-lg font-semibold tracking-[-0.01em] text-foreground">
          {title}
        </h2>
        <div id={descId} className="text-[15px] text-subtle">
          {description}
        </div>
      </ModalSection>
      <ModalSection className="flex flex-wrap justify-end gap-2 px-6 pb-6 pt-4">
        <Button onClick={onClose}>{cancelLabel}</Button>
        <Button
          look={variant === "danger" ? "danger" : "primary"}
          disabled={confirmDisabled}
          onClick={() => {
            onConfirm();
            onClose();
          }}
        >
          {confirmLabel}
        </Button>
      </ModalSection>
    </AppModal>
  );
}
