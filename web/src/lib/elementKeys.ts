/**
 * What tells the elements in the payload apart while the list changes around them.
 *
 * An element has no id of its own, and its place in the list is not one: removing the first moves
 * the rest up, and what one had chosen, or an answer still on its way to it, would pass to its
 * neighbour. These keys sit beside the list rather than in it, so they are neither stored nor sent.
 */
export interface ElementKeys {
    /** One key for each element, in the order of the list. */
    keys: number[];
    /** The key the next new element gets. Never one that has been used, so a late answer finds nobody. */
    next: number;
}

/** The keys for a list of `length`: new ones at the end when it has grown, the last ones dropped when it has shrunk. */
export function fitKeys({ keys, next }: ElementKeys, length: number): ElementKeys {
    const added = Array.from({ length: Math.max(0, length - keys.length) }, (_, i) => next + i);
    return { keys: [...keys.slice(0, length), ...added], next: next + added.length };
}

/** The keys once the element at `index` is gone. */
export function withoutKey({ keys, next }: ElementKeys, index: number): ElementKeys {
    return { keys: keys.filter((_, i) => i !== index), next };
}
