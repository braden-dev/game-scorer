import { LazyMotion, MotionConfig } from 'motion/react'
import { getPrefs } from '../fx/prefs.js'

const loadFeatures = () => import('motion/react').then((mod) => mod.domMax)

export default function MotionRoot({ children }) {
  const motionPref = getPrefs().motion
  const reducedMotion = motionPref === 'reduced' ? 'always' : motionPref === 'full' ? 'never' : 'user'
  return (
    <LazyMotion features={loadFeatures} strict={false}>
      <MotionConfig reducedMotion={reducedMotion}>
        {children}
      </MotionConfig>
    </LazyMotion>
  )
}
