import { useEffect, useRef, useState } from 'react'

const HOLD_MS = 1500

export default function App() {
  const videoRef = useRef(null)
  const cameraCanvasRef = useRef(null)
  const maskCanvasRef = useRef(null)
  const blurCanvasRef = useRef(null)
  const frameCanvasRef = useRef(null)
  const cursorRef = useRef(null)
  const breathRingRef = useRef(null)
  const flashRef = useRef(null)
  const photoStripRef = useRef(null)
  const undoActionRef = useRef(() => {})
  const clearActionRef = useRef(() => {})
  const retryCameraRef = useRef(() => {})
  const photoUrlsRef = useRef([])
  const statusTextRef = useRef('initializing…')

  const [status, setStatus] = useState('initializing…')
  const [countdown, setCountdown] = useState(null)
  const [photos, setPhotos] = useState([])
  const [cameraBlocked, setCameraBlocked] = useState(false)

  useEffect(() => {
    const video = videoRef.current
    const cameraCanvas = cameraCanvasRef.current
    const maskCanvas = maskCanvasRef.current
    const blurCanvas = blurCanvasRef.current
    const frameCanvas = frameCanvasRef.current
    const cursor = cursorRef.current
    const breathRing = breathRingRef.current
    const flash = flashRef.current

    const camCtx = cameraCanvas.getContext('2d')
    const maskCtx = maskCanvas.getContext('2d')
    const blurCtx = blurCanvas.getContext('2d')
    const frameCtx = frameCanvas.getContext('2d')
    const offscreen = document.createElement('canvas')
    const offCtx = offscreen.getContext('2d')

    let width = 0
    let height = 0
    let fogReady = false
    let breathCooldown = 0
    let smoothX = null
    let smoothY = null
    let trail = []
    let lastPointerX = null
    let lastPointerY = null
    let pinchActive = false
    let undoStack = []
    let isDrawingStroke = false
    let holdStart = null
    let countingDown = false
    let countTimer = null
    let ringTimer = null
    let renderFrame = null
    let handFrame = null
    let micFrame = null
    let hands = null
    let cameraStream = null
    let micStream = null
    let audioContext = null
    let mounted = true

    const updateStatus = (nextStatus) => {
      if (statusTextRef.current === nextStatus) return
      statusTextRef.current = nextStatus
      setStatus(nextStatus)
    }

    const resize = () => {
      width = window.innerWidth
      height = window.innerHeight
      ;[cameraCanvas, maskCanvas, blurCanvas, frameCanvas].forEach((canvas) => {
        canvas.width = width
        canvas.height = height
      })
      offscreen.width = width
      offscreen.height = height
      undoStack = []
    }

    const render = () => {
      renderFrame = requestAnimationFrame(render)
      if (video.readyState < 2) return

      camCtx.save()
      camCtx.translate(width, 0)
      camCtx.scale(-1, 1)
      camCtx.drawImage(video, 0, 0, width, height)
      camCtx.restore()

      offCtx.save()
      offCtx.filter = 'blur(14px) brightness(1.05)'
      offCtx.translate(width, 0)
      offCtx.scale(-1, 1)
      offCtx.drawImage(video, 0, 0, width, height)
      offCtx.restore()
      offCtx.fillStyle = 'rgba(205, 218, 228, 0.35)'
      offCtx.fillRect(0, 0, width, height)

      blurCtx.clearRect(0, 0, width, height)
      blurCtx.drawImage(offscreen, 0, 0)
      blurCtx.globalCompositeOperation = 'destination-in'
      blurCtx.drawImage(maskCanvas, 0, 0)
      blurCtx.globalCompositeOperation = 'source-over'
    }

    const addFog = (volume) => {
      if (breathCooldown > 0) {
        breathCooldown -= 1
        return
      }

      fogReady = true
      const cloudCount = 3 + Math.floor(Math.random() * 3)
      for (let index = 0; index < cloudCount; index += 1) {
        const centerX = width * 0.5 + (Math.random() - 0.5) * width * 0.6
        const centerY = height * 0.5 + (Math.random() - 0.5) * height * 0.3
        const radius = 100 + Math.random() * 200 + volume * 600
        const alpha = Math.min(1, 0.4 + volume * 4)
        const gradient = maskCtx.createRadialGradient(
          centerX,
          centerY,
          0,
          centerX,
          centerY,
          radius,
        )

        gradient.addColorStop(0, `rgba(255, 255, 255, ${alpha})`)
        gradient.addColorStop(0.5, `rgba(255, 255, 255, ${alpha * 0.65})`)
        gradient.addColorStop(1, 'rgba(255, 255, 255, 0)')
        maskCtx.save()
        maskCtx.globalCompositeOperation = 'source-over'
        maskCtx.fillStyle = gradient
        maskCtx.beginPath()
        maskCtx.arc(centerX, centerY, radius, 0, Math.PI * 2)
        maskCtx.fill()
        maskCtx.restore()
      }

      breathCooldown = 4
      if (!countingDown) updateStatus('pinch to draw')
    }

    const resetDraw = () => {
      smoothX = null
      smoothY = null
      trail = []
    }

    const eraseAt = (rawX, rawY) => {
      if (smoothX === null) {
        smoothX = rawX
        smoothY = rawY
      }
      smoothX += 0.48 * (rawX - smoothX)
      smoothY += 0.48 * (rawY - smoothY)
      trail.push({ x: smoothX, y: smoothY })
      if (trail.length > 6) trail.shift()
      if (trail.length < 2) return

      maskCtx.save()
      maskCtx.globalCompositeOperation = 'destination-out'
      maskCtx.strokeStyle = 'rgba(0, 0, 0, 1)'
      maskCtx.lineWidth = 40
      maskCtx.lineCap = 'round'
      maskCtx.lineJoin = 'round'
      maskCtx.beginPath()

      if (trail.length === 2) {
        maskCtx.moveTo(trail[0].x, trail[0].y)
        maskCtx.lineTo(trail[1].x, trail[1].y)
      } else {
        maskCtx.moveTo(
          (trail[0].x + trail[1].x) / 2,
          (trail[0].y + trail[1].y) / 2,
        )
        for (let index = 1; index < trail.length - 1; index += 1) {
          maskCtx.quadraticCurveTo(
            trail[index].x,
            trail[index].y,
            (trail[index].x + trail[index + 1].x) / 2,
            (trail[index].y + trail[index + 1].y) / 2,
          )
        }
      }

      maskCtx.stroke()
      maskCtx.restore()
    }

    const saveSnapshot = () => {
      undoStack.push(maskCtx.getImageData(0, 0, width, height))
      if (undoStack.length > 20) undoStack.shift()
    }

    undoActionRef.current = () => {
      if (undoStack.length > 0) {
        maskCtx.putImageData(undoStack.pop(), 0, 0)
      }
    }

    clearActionRef.current = () => {
      maskCtx.clearRect(0, 0, width, height)
      undoStack = []
      fogReady = false
      pinchActive = false
      resetDraw()
      updateStatus('blow on the screen')
    }

    const isLShape = (landmarks) =>
      landmarks[8].y < landmarks[6].y &&
      Math.abs(landmarks[4].x - landmarks[2].x) > 0.04 &&
      landmarks[12].y > landmarks[10].y &&
      landmarks[16].y > landmarks[14].y

    const drawCaptureFrame = (firstHand, secondHand, progress) => {
      frameCtx.clearRect(0, 0, width, height)
      const firstX = (1 - firstHand[8].x) * width
      const firstY = firstHand[8].y * height
      const secondX = (1 - secondHand[8].x) * width
      const secondY = secondHand[8].y * height
      const left = Math.min(firstX, secondX)
      const right = Math.max(firstX, secondX)
      const top = Math.min(firstY, secondY)
      const bottom = top + (right - left) * 0.75
      const cornerLength = (right - left) * 0.18

      frameCtx.strokeStyle = `rgba(255, 255, 255, ${0.5 + progress * 0.5})`
      frameCtx.lineWidth = 2 + progress * 1.5
      frameCtx.lineCap = 'square'
      ;[
        [left, top + cornerLength, left, top, left + cornerLength, top],
        [right - cornerLength, top, right, top, right, top + cornerLength],
        [left, bottom - cornerLength, left, bottom, left + cornerLength, bottom],
        [right - cornerLength, bottom, right, bottom, right, bottom - cornerLength],
      ].forEach(([x1, y1, x2, y2, x3, y3]) => {
        frameCtx.beginPath()
        frameCtx.moveTo(x1, y1)
        frameCtx.lineTo(x2, y2)
        frameCtx.lineTo(x3, y3)
        frameCtx.stroke()
      })
    }

    const doCapture = () => {
      flash.style.transition = 'none'
      flash.style.opacity = '0.9'
      window.setTimeout(() => {
        flash.style.transition = 'opacity 0.3s'
        flash.style.opacity = '0'
      }, 80)

      const snapshot = document.createElement('canvas')
      snapshot.width = width
      snapshot.height = height
      const snapshotContext = snapshot.getContext('2d')
      snapshotContext.drawImage(cameraCanvas, 0, 0)
      snapshotContext.drawImage(blurCanvas, 0, 0)
      snapshot.toBlob((blob) => {
        if (!blob || !mounted) return
        const url = URL.createObjectURL(blob)
        photoUrlsRef.current.push(url)
        setPhotos((currentPhotos) => [
          ...currentPhotos,
          { id: `${Date.now()}-${currentPhotos.length}`, url },
        ])
        requestAnimationFrame(() => {
          photoStripRef.current?.scrollTo({
            left: photoStripRef.current.scrollWidth,
            behavior: 'smooth',
          })
        })
        frameCtx.clearRect(0, 0, width, height)
        holdStart = null
        updateStatus(fogReady ? 'pinch to draw' : 'blow on the screen')
      }, 'image/png')
    }

    const startCountdown = () => {
      countingDown = true
      let count = 3
      setCountdown(count)
      updateStatus('get ready…')
      countTimer = window.setInterval(() => {
        count -= 1
        if (count > 0) {
          setCountdown(count)
        } else {
          window.clearInterval(countTimer)
          countTimer = null
          setCountdown(null)
          countingDown = false
          doCapture()
        }
      }, 1000)
    }

    const handleHandResults = (results) => {
      const allHands = results.multiHandLandmarks || []

      if (allHands.length >= 1 && !countingDown) {
        const landmarks =
          allHands.length === 1 || lastPointerX === null
            ? allHands[0]
            : allHands.reduce((closest, hand) => {
                const handX = (1 - hand[8].x) * width
                const handY = hand[8].y * height
                const closestX = (1 - closest[8].x) * width
                const closestY = closest[8].y * height
                const handDistance = Math.hypot(handX - lastPointerX, handY - lastPointerY)
                const closestDistance = Math.hypot(
                  closestX - lastPointerX,
                  closestY - lastPointerY,
                )
                return handDistance < closestDistance ? hand : closest
              })
        const fingerX = (1 - landmarks[8].x) * width
        const fingerY = landmarks[8].y * height
        const thumbX = (1 - landmarks[4].x) * width
        const thumbY = landmarks[4].y * height
        const palmIndexX = (1 - landmarks[5].x) * width
        const palmIndexY = landmarks[5].y * height
        const palmPinkyX = (1 - landmarks[17].x) * width
        const palmPinkyY = landmarks[17].y * height
        const pinchDistance = Math.hypot(fingerX - thumbX, fingerY - thumbY)
        const palmWidth = Math.max(
          1,
          Math.hypot(palmIndexX - palmPinkyX, palmIndexY - palmPinkyY),
        )
        const pinchRatio = pinchDistance / palmWidth
        const pinching = pinchRatio < (pinchActive ? 0.68 : 0.48)

        lastPointerX = fingerX
        lastPointerY = fingerY

        cursor.style.left = `${fingerX}px`
        cursor.style.top = `${fingerY}px`
        cursor.style.opacity = '1'

        if (pinching && fogReady) {
          pinchActive = true
          holdStart = null
          frameCtx.clearRect(0, 0, width, height)
          cursor.classList.add('drawing')
          if (!isDrawingStroke) {
            saveSnapshot()
            isDrawingStroke = true
          }
          eraseAt(fingerX, fingerY)
          updateStatus('drawing…')
          return
        }

        pinchActive = false
        cursor.classList.remove('drawing')
        isDrawingStroke = false
        resetDraw()
      } else if (!countingDown) {
        cursor.style.opacity = '0'
        lastPointerX = null
        lastPointerY = null
        pinchActive = false
        isDrawingStroke = false
        resetDraw()
      }

      if (!countingDown) {
        const bothHandsFormL =
          allHands.length === 2 && isLShape(allHands[0]) && isLShape(allHands[1])

        if (bothHandsFormL) {
          if (!holdStart) holdStart = Date.now()
          const elapsed = Date.now() - holdStart
          drawCaptureFrame(allHands[0], allHands[1], Math.min(elapsed / HOLD_MS, 1))
          updateStatus('📷 hold…')
          if (elapsed >= HOLD_MS) {
            holdStart = null
            frameCtx.clearRect(0, 0, width, height)
            startCountdown()
          }
        } else {
          if (holdStart) {
            holdStart = null
            frameCtx.clearRect(0, 0, width, height)
          }
          if (!fogReady) updateStatus('blow on the screen')
          else if (allHands.length >= 1) updateStatus('pinch to draw')
        }
      }
    }

    const stopCameraResources = async () => {
      if (handFrame) {
        cancelAnimationFrame(handFrame)
        handFrame = null
      }
      if (hands) {
        await hands.close()
        hands = null
      }
      cameraStream?.getTracks().forEach((track) => track.stop())
      cameraStream = null
      video.srcObject = null
    }

    const startCamera = async () => {
      try {
        if (!navigator.mediaDevices?.getUserMedia) {
          throw new Error('Camera API is unavailable in this browser')
        }

        await stopCameraResources()
        cameraStream = await navigator.mediaDevices.getUserMedia({
          video: {
            width: { ideal: 1280 },
            height: { ideal: 720 },
            facingMode: 'user',
          },
          audio: false,
        })
        if (!mounted) {
          cameraStream.getTracks().forEach((track) => track.stop())
          return false
        }
        video.srcObject = cameraStream
        await video.play()

        if (typeof window.Hands !== 'function') {
          throw new Error('MediaPipe Hands failed to load')
        }
        hands = new window.Hands({
          locateFile: (file) => `https://cdn.jsdelivr.net/npm/@mediapipe/hands/${file}`,
        })
        hands.setOptions({
          maxNumHands: 2,
          modelComplexity: 1,
          minDetectionConfidence: 0.6,
          minTrackingConfidence: 0.5,
        })
        hands.onResults(handleHandResults)

        const processHands = async () => {
          if (!mounted || !hands) return
          try {
            if (video.readyState >= 2) {
              await hands.send({ image: video })
            }
          } catch (error) {
            console.warn('Hand tracking frame failed', error)
          }
          if (mounted && hands) handFrame = requestAnimationFrame(processHands)
        }

        resize()
        render()
        handFrame = requestAnimationFrame(processHands)
        setCameraBlocked(false)
        updateStatus('blow on the screen')
        return true
      } catch (error) {
        console.error('Camera startup failed', error)
        await stopCameraResources()
        if (mounted) {
          setCameraBlocked(true)
          updateStatus('camera access needed')
        }
        return false
      }
    }

    const startMic = async () => {
      try {
        micStream = await navigator.mediaDevices.getUserMedia({ audio: true })
        if (!mounted) return
        audioContext = new AudioContext()
        const source = audioContext.createMediaStreamSource(micStream)
        const highPass = audioContext.createBiquadFilter()
        highPass.type = 'highpass'
        highPass.frequency.value = 800
        source.connect(highPass)
        const analyser = audioContext.createAnalyser()
        analyser.fftSize = 512
        highPass.connect(analyser)
        const buffer = new Float32Array(analyser.frequencyBinCount)

        const readMic = () => {
          micFrame = requestAnimationFrame(readMic)
          analyser.getFloatTimeDomainData(buffer)
          let energy = 0
          for (const value of buffer) energy += value * value
          const rms = Math.sqrt(energy / buffer.length)
          if (rms > 0.014) {
            addFog(rms)
            breathRing.classList.add('active')
            window.clearTimeout(ringTimer)
            ringTimer = window.setTimeout(() => breathRing.classList.remove('active'), 300)
          }
        }
        readMic()
      } catch {
        // The camera experience still works if microphone permission is declined.
      }
    }

    const startExperience = async () => {
      setCameraBlocked(false)
      updateStatus('initializing…')
      const cameraStarted = await startCamera()
      if (cameraStarted && !micStream) await startMic()
    }

    retryCameraRef.current = startExperience
    window.addEventListener('resize', resize)
    resize()
    startExperience()

    return () => {
      mounted = false
      window.removeEventListener('resize', resize)
      if (renderFrame) cancelAnimationFrame(renderFrame)
      if (handFrame) cancelAnimationFrame(handFrame)
      if (micFrame) cancelAnimationFrame(micFrame)
      if (countTimer) window.clearInterval(countTimer)
      if (ringTimer) window.clearTimeout(ringTimer)
      hands?.close()
      cameraStream?.getTracks().forEach((track) => track.stop())
      micStream?.getTracks().forEach((track) => track.stop())
      audioContext?.close()
      photoUrlsRef.current.forEach((url) => URL.revokeObjectURL(url))
      undoActionRef.current = () => {}
      clearActionRef.current = () => {}
      retryCameraRef.current = () => {}
    }
  }, [])

  const savePhoto = (photo) => {
    const link = document.createElement('a')
    link.href = photo.url
    link.download = `breath-mirror-${Date.now()}.png`
    link.click()
  }

  return (
    <main id="container">
      <video ref={videoRef} autoPlay playsInline muted aria-hidden="true" />
      <canvas ref={cameraCanvasRef} id="cameraCanvas" aria-hidden="true" />
      <canvas ref={maskCanvasRef} id="maskCanvas" aria-hidden="true" />
      <canvas ref={blurCanvasRef} id="blurCanvas" aria-hidden="true" />
      <canvas ref={frameCanvasRef} id="frameCanvas" aria-hidden="true" />

      <div ref={cursorRef} id="cursor" aria-hidden="true" />
      <div id="status" role="status" aria-live="polite">
        {status}
      </div>
      <div ref={breathRingRef} id="breathRing" aria-hidden="true" />
      {cameraBlocked && (
        <button
          id="cameraRetry"
          type="button"
          onClick={() => retryCameraRef.current()}
        >
          enable camera
        </button>
      )}
      <div id="countdown" className={countdown ? 'show' : ''} aria-live="assertive">
        {countdown}
      </div>

      <div id="btnGroup">
        <button type="button" onClick={() => undoActionRef.current()}>
          ↩ undo
        </button>
        <button type="button" onClick={() => clearActionRef.current()}>
          ✕ clear
        </button>
      </div>

      <div ref={photoStripRef} id="photoStrip" aria-label="Captured photos">
        {photos.map((photo) => (
          <div className="photo-thumb" key={photo.id}>
            <img src={photo.url} alt="Breath Mirror capture" />
            <button className="save-btn" type="button" onClick={() => savePhoto(photo)}>
              ↓ save
            </button>
          </div>
        ))}
      </div>
      <div ref={flashRef} id="flash" aria-hidden="true" />
    </main>
  )
}
