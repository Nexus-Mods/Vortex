/** Load order is one page to the user, registered under a different id by each kind of game. */
const LOAD_ORDER_PAGES = ["file-based-loadorder", "generic-loadorder"];

/** What `resolvePage` needs. */
export interface IResolvePageOptions {
  /** Ids of the pages the context can show. */
  pageIds: string[];
  /** The page wanted, unset when nothing is remembered. */
  pageId: string | undefined;
}

/**
 * The page to show for `pageId`: itself if it can be shown, else the context's own load order
 * page for a load order page, else undefined.
 */
export const resolvePage = ({ pageIds, pageId }: IResolvePageOptions): string | undefined => {
  if (!pageId) {
    return undefined;
  }
  if (pageIds.includes(pageId)) {
    return pageId;
  }
  if (!LOAD_ORDER_PAGES.includes(pageId)) {
    return undefined;
  }
  return pageIds.find((id) => LOAD_ORDER_PAGES.includes(id));
};
