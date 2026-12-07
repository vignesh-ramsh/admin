import { createContext, useContext, useEffect, useState, type ReactNode } from "react";

/* Pages push their context (the open table, the open schema file) into
   the top bar's breadcrumb trail. */
const Ctx = createContext<{ crumb: ReactNode; setCrumb: (n: ReactNode) => void }>({ crumb: null, setCrumb: () => {} });

export function CrumbProvider({ children }: { children: ReactNode }) {
  const [crumb, setCrumb] = useState<ReactNode>(null);
  return <Ctx.Provider value={{ crumb, setCrumb }}>{children}</Ctx.Provider>;
}
export const useCrumbSlot = () => useContext(Ctx).crumb;
export function usePageCrumb(node: ReactNode, deps: unknown[]) {
  const { setCrumb } = useContext(Ctx);
  useEffect(() => {
    setCrumb(node);
    return () => setCrumb(null);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, deps);
}
