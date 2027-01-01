import { useRef, type ReactNode, type Ref } from "react";
import { ArrowLeft, ChevronsUpDown } from "lucide-react";
import { cn } from "../lib/cn";
import { IconButton } from "../ui/Button";
import { Popover } from "../ui/Popover";

/** The header of one table or schema file: a back button to the list it came from, and the name as a drop-down that
 *  jumps straight to another one (a bottom sheet on a phone). */
export function ItemHeader({ name, back, backLabel, picker, pickerLabel, open, setOpen, stepRef, sub, actions }: {
  name: string;
  back: () => void;
  backLabel: string;
  /** What the drop-down holds: the table or file explorer. */
  picker: ReactNode;
  pickerLabel: string;
  open: boolean;
  setOpen: (v: boolean) => void;
  /** From useStepThrough: the mouse wheel over the name steps to the next or previous one. */
  stepRef?: Ref<HTMLHeadingElement>;
  /** Under the name: its physical name and badges. */
  sub?: ReactNode;
  actions?: ReactNode;
}) {
  const btn = useRef<HTMLButtonElement>(null);
  return (
    <header className="min-w-0">
      <div className="flex items-center justify-between gap-2 sm:gap-4">
        <div className="flex min-w-0 flex-1 items-center gap-1 sm:gap-1.5">
          <IconButton size="xs" label={backLabel} icon={<ArrowLeft size={13} />} onClick={back} className="border border-border-strong bg-surface shadow-card max-sm:h-8 max-sm:w-8" />
          <h1 ref={stepRef} className="min-w-0 flex-1">
            <button
              ref={btn}
              type="button"
              onClick={() => setOpen(!open)}
              aria-haspopup="dialog"
              aria-expanded={open}
              title={`${pickerLabel} ( [ ). Next: ⇧↓, previous: ⇧↑, or scroll here`}
              className={cn("flex h-9 max-w-full items-center gap-1.5 rounded-lg px-2 text-[22px] font-semibold tracking-[-0.015em] hover:bg-hover max-lg:text-[18px] max-sm:h-10", open && "bg-active")}
            >
              <span className="truncate">{name}</span>
              <ChevronsUpDown size={16} className="shrink-0 text-text-faint" />
            </button>
          </h1>
        </div>
        {actions && <div className="flex shrink-0 items-center gap-1.5 max-sm:gap-1">{actions}</div>}
      </div>
      {sub && <div className="mt-0.5 flex min-h-5 flex-wrap items-center gap-1.5 pl-[38px] max-sm:mt-1 max-sm:pl-[44px]">{sub}</div>}
      <Popover anchor={btn.current} open={open} onClose={() => setOpen(false)} width={340} title={pickerLabel} className="overflow-hidden">
        <div className="h-[min(620px,72vh)] max-sm:h-[72dvh]">{picker}</div>
      </Popover>
    </header>
  );
}
