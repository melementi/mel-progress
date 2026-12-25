// The terminal's send button: a surface module drawn by a Client in BesidePrompt; a release posts the press.
export default function Send(_props: unknown, surface: any) {
  const { Text } = surface.elements
  if (surface.state === undefined) {
    surface.onPointer((ev: { type: string }) => {
      if (ev.type === 'up') surface.post({ press: true })
    })
    surface.setState({ ready: true })
  }
  return (
    <Text bold color="#FFFFFF" backgroundColor="claude">
      {' ↑ '}
    </Text>
  )
}
