import useAuth from '../auth/useAuth';

/**
 * Which product package the active centre has, in the words the screens use.
 *
 *   Visits only      (RIS)        hasVisits, no pictures
 *   Cloud PACS only  (PACS)       hasPics, no visits — the Cloud PACS board is the doctor's work list
 *   Both             (RIS + PACS) visits and pictures joined up
 *
 * The rule every screen follows: a part the centre has not bought is left out,
 * never shown greyed or locked.
 *
 * `modules` is null while the subscription is still loading; until then both
 * are treated as present so nothing flickers away and back.
 */
export default function usePackage() {
  const { modules } = useAuth();
  const known = Array.isArray(modules);
  const hasVisits = !known || modules.includes('RIS');
  const hasPics = !known || modules.includes('PACS');
  return {
    known,
    hasVisits,
    hasPics,
    pacsOnly: known && hasPics && !hasVisits,
    visitsOnly: known && hasVisits && !hasPics,
  };
}
