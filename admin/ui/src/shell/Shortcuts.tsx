import { Keyboard } from "lucide-react";
import { Dialog } from "../ui/Dialog";
import { Kbd } from "../ui/Button";

const SECTIONS: { title: string; keys: [string[], string][] }[] = [
  { title: "Everywhere", keys: [[["⌘", "K"], "Command palette"], [["⌘", "B"], "Collapse sidebar"], [["T"], "Theme menu"], [["?"], "This sheet"], [["G", "D"], "Go to Data Browser"], [["G", "S"], "Go to Schema Builder"], [["G", "O"], "Go to Health"]] },
  { title: "Data Browser", keys: [[["/"], "Search rows"], [["F"], "Add a filter"], [["["], "Jump to another table"], [["⇧", "↓ ↑"], "Next or previous table"], [["↑", "↓"], "Move between rows"], [["↵"], "Open row to edit it (or click it)"], [["Space"], "Select row"], [["N"], "New row"], [["⌘", "C"], "Copy row id"], [["⇧", "↓ ↑"], "Next or previous row in the pop-up"], [["M"], "Maximize the pop-up"], [["⌘", "S"], "Save row"]] },
  { title: "Schema Builder", keys: [[["N"], "Add field"], [["↑", "↓"], "Select field"], [["⌥", "↑ ↓"], "Move field"], [["⌘", "D"], "Duplicate field"], [["⌫"], "Remove field"], [["⌘", "S"], "Review and apply"], [["["], "Jump to another file"], [["⇧", "↓ ↑"], "Next or previous file"]] },
];

export function ShortcutsDialog({ onClose }: { onClose: () => void }) {
  return (
    <Dialog title="Keyboard shortcuts" description="Every action has a key. Press ? anywhere to bring this back." icon={<Keyboard size={16} />} onClose={onClose} size="lg">
      <div className="grid gap-6 sm:grid-cols-2 lg:grid-cols-3">
        {SECTIONS.map((s) => (
          <section key={s.title}>
            <h3 className="mb-2 text-[13px] font-semibold">{s.title}</h3>
            <ul className="flex flex-col">
              {s.keys.map(([keys, label]) => (
                <li key={label} className="flex items-center justify-between gap-3 border-b border-border py-1.5 text-[13px] last:border-0">
                  <span className="text-text-muted">{label}</span>
                  <span className="flex shrink-0 gap-1">{keys.map((k) => <Kbd key={k}>{k}</Kbd>)}</span>
                </li>
              ))}
            </ul>
          </section>
        ))}
      </div>
    </Dialog>
  );
}
