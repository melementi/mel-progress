// The terminal's voice button: a surface module drawn by a Client in BesidePrompt; a release posts the press.
// It has no lit state: the engine tells a plugin nothing about dictation.
export default function Voice(_props: unknown, surface: any) {
  const { Text } = surface.elements
  if (surface.state === undefined) {
    surface.onPointer((ev: { type: string }) => {
      if (ev.type === 'up') surface.post({ press: true })
    })
    surface.setState({ ready: true })
  }
  return <Text>{'🎙 '}</Text>
}
