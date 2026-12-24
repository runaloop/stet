// tree-fixture: tsx-view
export type Props = { name: string };

export function Hello({ name }: Props) {
  return <a href="#x">{name}</a>;
}
