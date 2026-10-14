import { MotionConfig } from 'motion/react'
import Home from './pages/Home.jsx'

export default function App() {
  // reducedMotion="user" makes Motion skip transform/layout animation
  // whenever the visitor has "reduce motion" enabled in their OS.
  return (
    <MotionConfig reducedMotion="user">
      <Home />
    </MotionConfig>
  )
}
