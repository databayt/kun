// Server-safe: turns the fumadocs page tree into plain, serializable groups.
// A "---Label---" entry in meta.json becomes a labeled group; everything
// before the first one is the leading, unlabeled group.
import type { docsSource } from "@/lib/source"

type Tree = typeof docsSource.pageTree
type TreeNode = Tree["children"][number]
type PageNode = Extract<TreeNode, { type: "page" }>
type FolderNode = Extract<TreeNode, { type: "folder" }>

export type DocItem = { name: string; url: string }
export type DocGroup = { id: string; label?: string; items: DocItem[] }

const text = (node: unknown, fallback: string): string =>
  typeof node === "string" ? node : fallback

function toItem(node: PageNode): DocItem {
  return {
    url: node.url,
    name: text(node.name, node.url.split("/").filter(Boolean).pop() ?? node.url),
  }
}

/** Every page under a folder (its index first), nesting flattened. */
function flatten(folder: FolderNode): PageNode[] {
  const pages: PageNode[] = folder.index ? [folder.index] : []
  for (const child of folder.children) {
    if (child.type === "page") pages.push(child)
    else if (child.type === "folder") pages.push(...flatten(child))
  }
  return pages
}

// Arabic twins (seek.ar.mdx) are separate files; the language switcher
// reaches them, the sidebar does not list them.
const isTwin = (url: string) => url.endsWith(".ar")

export function buildDocGroups(tree: Tree): DocGroup[] {
  const groups: DocGroup[] = [{ id: "start", items: [] }]
  for (const node of tree.children) {
    const last = groups[groups.length - 1]
    if (node.type === "separator") {
      const label = text(node.name, "")
      groups.push({ id: `s:${label}`, label, items: [] })
    } else if (node.type === "page") {
      if (!isTwin(node.url)) last.items.push(toItem(node))
    } else if (node.type === "folder") {
      last.items.push(
        ...flatten(node)
          .filter((p) => !isTwin(p.url))
          .map(toItem)
      )
    }
  }
  return groups.filter((g) => g.items.length > 0)
}
