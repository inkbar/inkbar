import { createViewer } from '@inkbar/core/dom'
import '@inkbar/theme/theme.css'
import { assets } from 'virtual:inkbar-assets'

// The backend serves the PDF named in `?file=`, from its own origin.
const file = new URLSearchParams(location.search).get('file') ?? 'form-scripted.pdf'

createViewer(document.getElementById('viewer')!, { source: `/files/${file}`, assets })
