import { createContext } from 'preact'
import { useContext } from 'preact/hooks'
import { type ImageResizer, resizeImage } from '../images/resizeImage'

/** Which resize to use: the browser one, unless a test supplies a stand-in. */
export const ResizerContext = createContext<ImageResizer>(resizeImage)

export const useResizer = (): ImageResizer => useContext(ResizerContext)
