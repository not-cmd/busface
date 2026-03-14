/**
 * Client-side face detection utility
 * Runs face detection in the browser to avoid server payload limits
 */

import * as tf from '@tensorflow/tfjs';
import '@tensorflow/tfjs-backend-webgl';

let blazefaceModel: any = null;

/**
 * Load the BlazeFace model (client-side)
 */
export async function loadFaceDetectionModel() {
  if (blazefaceModel) return blazefaceModel;

  try {
    // Ensure TensorFlow.js is ready
    await tf.ready();

    // Dynamically import BlazeFace to avoid SSR issues
    const blazeface = await import('@tensorflow-models/blazeface');
    blazefaceModel = await blazeface.load();

    console.log('BlazeFace model loaded successfully (client-side)');
    return blazefaceModel;
  } catch (error) {
    console.error('Error loading BlazeFace model:', error);
    throw error;
  }
}

/**
 * Detect faces in an image (client-side)
 * @param returnTensors - Whether to return tensors (set to true for better detection)
 * @param iouThreshold - IoU threshold for face detection (lower = more sensitive)
 * @param scoreThreshold - Score threshold for face detection (lower = more sensitive)
 */
export async function detectFacesClient(
  imageElement: HTMLImageElement | HTMLCanvasElement | HTMLVideoElement,
  returnTensors: boolean = true,
  iouThreshold: number = 0.3,
  scoreThreshold: number = 0.5,
  maxFaces: number = 10 // Support up to 10 faces in frame
): Promise<any[]> {
  try {
    const model = await loadFaceDetectionModel();

    // Convert to tensor
    const tensor = tf.browser.fromPixels(imageElement);

    // Detect faces - BlazeFace returns all detected faces
    // returnTensors=true provides better detection with landmarks
    const predictions = await model.estimateFaces(
      tensor,
      returnTensors
    );

    // BlazeFace doesn't use the iou/score thresholds in estimateFaces
    // It has its own internal filtering, so we just limit to maxFaces
    // The scoreThreshold parameter is kept for API compatibility but not used here
    const limitedPredictions = predictions.slice(0, maxFaces);

    // Clean up
    tensor.dispose();

    return limitedPredictions;
  } catch (error) {
    console.error('Error detecting faces (client):', error);
    return [];
  }
}

/**
 * Generate face embedding (client-side version matching server)
 * Always generates a 512-dimensional embedding for consistency
 */
export function generateFaceEmbeddingClient(faceTensor: tf.Tensor3D): Float32Array {
  return tf.tidy(() => {
    // MATCH SERVER: Resize to 256x256 first
    const resized = tf.image.resizeBilinear(faceTensor, [256, 256]);

    // Convert to grayscale and normalize
    const grayscale = tf.image.rgbToGrayscale(resized);
    const normalizedGray = tf.div(grayscale, 255.0);

    // MATCH SERVER: Enhance contrast
    const enhanced = tf.clipByValue(
      tf.mul(normalizedGray, 1.15), // 15% contrast boost
      0,
      1
    );

    // MATCH SERVER: Scale back to 0-255 and tile to 3 channels
    const enhancedScaled = tf.mul(enhanced, 255);
    const grayscale3Channel = tf.tile(enhancedScaled, [1, 1, 3]) as tf.Tensor3D;

    // Generate multiple scales for better features - MATCH SERVER-SIDE EXACTLY
    const scales = [1.0, 0.85, 0.7, 0.5];
    const featureMaps = scales.map(scale => {
      const scaled = tf.image.resizeBilinear(
        grayscale3Channel,
        [Math.round(224 * scale), Math.round(224 * scale)]
      );

      // Extract features using moments and histogram - MATCH SERVER
      const moments = tf.moments(scaled, [0, 1]);
      const mean = moments.mean;
      const variance = moments.variance;

      // Create histogram-like features - MATCH SERVER
      const bins = 32;
      const minVal = tf.min(scaled);
      const maxVal = tf.max(scaled);
      const range = maxVal.sub(minVal);
      const step = range.div(tf.scalar(bins));

      // Generate histogram features using tf.stack
      const histogramBins = [];
      for (let i = 0; i < bins; i++) {
        const binStart = minVal.add(step.mul(tf.scalar(i)));
        const binEnd = binStart.add(step);
        const mask = tf.logicalAnd(
          tf.greaterEqual(scaled, binStart),
          tf.less(scaled, binEnd)
        );
        const count = tf.sum(tf.cast(mask, 'float32'));
        histogramBins.push(count);
      }
      const histogram = tf.stack(histogramBins);

      return tf.concat([mean, variance, histogram]);
    });

    // Combine all features
    const combined = tf.concat(featureMaps);

    // Ensure exactly 512 dimensions - MATCH SERVER-SIDE LOGIC
    const targetSize = 512;
    let finalFeatures: tf.Tensor1D;

    if (combined.shape[0] > targetSize) {
      // If we have more features, truncate to 512
      finalFeatures = combined.slice([0], [targetSize]) as tf.Tensor1D;
    } else if (combined.shape[0] < targetSize) {
      // If we have fewer features, replicate and pad intelligently
      // This prevents having large blocks of zeros
      const repetitions = Math.floor(targetSize / combined.shape[0]);
      const remainder = targetSize % combined.shape[0];

      const repeated = [];
      for (let i = 0; i < repetitions; i++) {
        repeated.push(combined);
      }
      if (remainder > 0) {
        repeated.push(combined.slice([0], [remainder]));
      }

      finalFeatures = tf.concat(repeated) as tf.Tensor1D;
    } else {
      finalFeatures = combined as tf.Tensor1D;
    }

    // Normalize features AFTER ensuring correct size
    const featuresMean = tf.mean(finalFeatures);
    const featureVariance = tf.moments(finalFeatures).variance;
    const featuresStd = tf.sqrt(tf.add(featureVariance, 1e-8));

    const normalizedFeatures = tf.div(
      tf.sub(finalFeatures, featuresMean),
      featuresStd
    ) as tf.Tensor1D;

    const result = normalizedFeatures.dataSync() as Float32Array;

    // Embedding normalized (logging disabled for performance)

    return result;
  });
}

/**
 * Calculate cosine similarity between two embeddings
 */
export function calculateSimilarity(embedding1: Float32Array, embedding2: Float32Array): number {
  if (embedding1.length !== embedding2.length) {
    console.error('Embeddings must have the same length');
    return 0;
  }

  let dotProduct = 0;
  let norm1 = 0;
  let norm2 = 0;

  for (let i = 0; i < embedding1.length; i++) {
    dotProduct += embedding1[i] * embedding2[i];
    norm1 += embedding1[i] * embedding1[i];
    norm2 += embedding2[i] * embedding2[i];
  }

  const magnitude = Math.sqrt(norm1) * Math.sqrt(norm2);
  if (magnitude === 0) return 0;

  return dotProduct / magnitude;
}

/**
 * Extract face crop from canvas
 */
export function extractFaceCrop(
  canvas: HTMLCanvasElement,
  boundingBox: { x: number; y: number; width: number; height: number },
  isMirrored: boolean = false
): HTMLCanvasElement {
  const faceCanvas = document.createElement('canvas');

  // CRITICAL: Set canvas dimensions BEFORE getting context
  // MUST match server-side createFaceCrop size (224x224) for embedding compatibility
  faceCanvas.width = 224;
  faceCanvas.height = 224;

  const ctx = faceCanvas.getContext('2d', { willReadFrequently: true });

  if (!ctx) throw new Error('Failed to get canvas context');

  // Validate bounding box
  if (!boundingBox ||
    typeof boundingBox.x !== 'number' ||
    typeof boundingBox.y !== 'number' ||
    typeof boundingBox.width !== 'number' ||
    typeof boundingBox.height !== 'number' ||
    !isFinite(boundingBox.x) ||
    !isFinite(boundingBox.y) ||
    !isFinite(boundingBox.width) ||
    !isFinite(boundingBox.height) ||
    boundingBox.width <= 0 ||
    boundingBox.height <= 0) {
    console.error('❌ Invalid bounding box:', boundingBox);
    // Return a blank canvas
    ctx.fillStyle = 'black';
    ctx.fillRect(0, 0, 224, 224);
    return faceCanvas;
  }

  // Add padding around face
  const padding = 0.2;
  const paddedX = Math.max(0, boundingBox.x - boundingBox.width * padding);
  const paddedY = Math.max(0, boundingBox.y - boundingBox.height * padding);
  const paddedWidth = Math.min(
    canvas.width - paddedX,
    boundingBox.width * (1 + 2 * padding)
  );
  const paddedHeight = Math.min(
    canvas.height - paddedY,
    boundingBox.height * (1 + 2 * padding)
  );

  // Ensure all values are valid finite numbers
  if (!isFinite(paddedX) || !isFinite(paddedY) || !isFinite(paddedWidth) || !isFinite(paddedHeight) ||
    paddedWidth <= 0 || paddedHeight <= 0) {
    console.error('❌ Invalid padded region:', { paddedX, paddedY, paddedWidth, paddedHeight });
    ctx.fillStyle = 'black';
    ctx.fillRect(0, 0, 224, 224);
    return faceCanvas;
  }

  // Draw with explicit integer coordinates, ensuring they're within bounds
  try {
    const srcX = Math.max(0, Math.min(canvas.width - 1, Math.floor(paddedX)));
    const srcY = Math.max(0, Math.min(canvas.height - 1, Math.floor(paddedY)));
    const srcW = Math.max(1, Math.min(canvas.width - srcX, Math.floor(paddedWidth)));
    const srcH = Math.max(1, Math.min(canvas.height - srcY, Math.floor(paddedHeight)));

    ctx.drawImage(
      canvas,
      srcX,
      srcY,
      srcW,
      srcH,
      0,
      0,
      224,
      224
    );

    // Verify the draw worked
    const verifyData = ctx.getImageData(0, 0, 10, 10);
    const verifyAvg = Array.from(verifyData.data).reduce((a, b) => a + b, 0) / verifyData.data.length;
    console.log('✅ Face crop result pixel average:', verifyAvg.toFixed(2));

    // Un-mirror if the source was from a front camera
    if (isMirrored) {
      const tempCanvas = document.createElement('canvas');
      tempCanvas.width = 224;
      tempCanvas.height = 224;
      const tempCtx = tempCanvas.getContext('2d');
      if (tempCtx) {
        tempCtx.translate(224, 0);
        tempCtx.scale(-1, 1);
        tempCtx.drawImage(faceCanvas, 0, 0);
        ctx.clearRect(0, 0, 224, 224);
        ctx.drawImage(tempCanvas, 0, 0);
      }
    }

    // Apply center-weighted Gaussian mask to isolate face from adjacent people
    const imgData = ctx.getImageData(0, 0, 224, 224);
    const pixels = imgData.data;
    const cx = 112, cy = 112;
    const sigma = 80; // ~70% of half-width
    const sigmaSq2 = 2 * sigma * sigma;

    for (let py = 0; py < 224; py++) {
      for (let px = 0; px < 224; px++) {
        const dx = px - cx;
        const dy = py - cy;
        const weight = Math.exp(-(dx * dx + dy * dy) / sigmaSq2);
        // Blend toward gray (128) for peripheral pixels
        const blendFactor = 0.3 + 0.7 * weight; // Min 30% original at edges
        const idx = (py * 224 + px) * 4;
        pixels[idx] = Math.round(pixels[idx] * blendFactor + 128 * (1 - blendFactor));
        pixels[idx + 1] = Math.round(pixels[idx + 1] * blendFactor + 128 * (1 - blendFactor));
        pixels[idx + 2] = Math.round(pixels[idx + 2] * blendFactor + 128 * (1 - blendFactor));
      }
    }
    ctx.putImageData(imgData, 0, 0);
  } catch (e) {
    console.error('❌ Failed to draw image to face canvas:', e);
  }

  return faceCanvas;
}

/**
 * Match detected face against stored embeddings
 */
export interface StoredFaceEmbedding {
  studentId: string;
  studentName: string;
  embedding: number[];
  allEmbeddings?: Array<{
    embedding: number[];
    uid: string;
    angle: number; // 0=front, 1=right, 2=left, 3=up, 4=down
  }>;
}

export interface FaceMatch {
  studentId: string;
  studentName: string;
  confidence: number;
  isHighConfidence: boolean;
  isPotentialMatch: boolean;
}

export function matchFace(
  faceEmbedding: Float32Array,
  storedEmbeddings: StoredFaceEmbedding[]
): FaceMatch | null {
  if (storedEmbeddings.length === 0) {
    return null;
  }

  // TUNED THRESHOLDS: Raised to reduce false positives with histogram-based embeddings
  const HIGH_CONFIDENCE = 0.70;   // Strong match - confident identification
  const MEDIUM_CONFIDENCE = 0.60; // Decent match - potential, requires verification  
  const MIN_THRESHOLD = 0.50;     // Minimum to consider a match

  let bestMatch: FaceMatch | null = null;
  let bestSimilarity = 0;
  let secondBestSimilarity = 0;
  let secondBestMatch: FaceMatch | null = null;

  const studentMatches: Map<string, { bestSimilarity: number; angleSimilarities: number[] }> = new Map();

  for (const stored of storedEmbeddings) {
    // Try all angles if multi-angle embeddings are available
    if (stored.allEmbeddings && stored.allEmbeddings.length > 1) {
      // Multi-angle matching: collect similarities from all angles
      const angleSimilarities: number[] = [];

      for (const angleEmb of stored.allEmbeddings) {
        const storedArray = new Float32Array(angleEmb.embedding);

        if (storedArray.length !== faceEmbedding.length) {
          continue;
        }

        const similarity = calculateSimilarity(faceEmbedding, storedArray);
        angleSimilarities.push(similarity);
      }

      if (angleSimilarities.length > 0) {
        const maxSimilarity = Math.max(...angleSimilarities);
        const aboveThreshold = angleSimilarities.filter(s => s >= MIN_THRESHOLD).length;

        // Relaxed: require at least 1 angle above threshold (best angle is enough)
        if (maxSimilarity >= MIN_THRESHOLD && aboveThreshold >= 1) {
          studentMatches.set(stored.studentId, {
            bestSimilarity: maxSimilarity,
            angleSimilarities
          });

          if (maxSimilarity > bestSimilarity) {
            secondBestSimilarity = bestSimilarity;
            secondBestMatch = bestMatch;
            bestSimilarity = maxSimilarity;
            bestMatch = {
              studentId: stored.studentId,
              studentName: stored.studentName,
              confidence: maxSimilarity,
              isHighConfidence: maxSimilarity >= HIGH_CONFIDENCE,
              isPotentialMatch: maxSimilarity >= MEDIUM_CONFIDENCE && maxSimilarity < HIGH_CONFIDENCE,
            };
          } else if (maxSimilarity > secondBestSimilarity) {
            secondBestSimilarity = maxSimilarity;
            secondBestMatch = {
              studentId: stored.studentId,
              studentName: stored.studentName,
              confidence: maxSimilarity,
              isHighConfidence: maxSimilarity >= HIGH_CONFIDENCE,
              isPotentialMatch: maxSimilarity >= MEDIUM_CONFIDENCE && maxSimilarity < HIGH_CONFIDENCE,
            };
          }
        }
      }
    } else {
      // Single embedding (old format or only one angle captured)
      const storedArray = new Float32Array(stored.embedding);

      // Validate stored embedding
      if (storedArray.length !== faceEmbedding.length) {
        continue;
      }

      const similarity = calculateSimilarity(faceEmbedding, storedArray);

      if (similarity >= MIN_THRESHOLD) {
        studentMatches.set(stored.studentId, {
          bestSimilarity: similarity,
          angleSimilarities: [similarity]
        });

        if (similarity > bestSimilarity) {
          secondBestSimilarity = bestSimilarity;
          secondBestMatch = bestMatch;
          bestSimilarity = similarity;
          bestMatch = {
            studentId: stored.studentId,
            studentName: stored.studentName,
            confidence: similarity,
            isHighConfidence: similarity >= HIGH_CONFIDENCE,
            isPotentialMatch: similarity >= MEDIUM_CONFIDENCE && similarity < HIGH_CONFIDENCE,
          };
        } else if (similarity > secondBestSimilarity) {
          secondBestSimilarity = similarity;
          secondBestMatch = {
            studentId: stored.studentId,
            studentName: stored.studentName,
            confidence: similarity,
            isHighConfidence: similarity >= HIGH_CONFIDENCE,
            isPotentialMatch: similarity >= MEDIUM_CONFIDENCE && similarity < HIGH_CONFIDENCE,
          };
        }
      }
    }
  }

  // Validate best match with additional checks
  if (bestMatch && bestSimilarity >= MIN_THRESHOLD) {
    // Check confidence gap between best and second-best match
    const confidenceGap = bestSimilarity - secondBestSimilarity;

    // Require a gap (at least 0.12) between top two matches to avoid ambiguity
    if (secondBestMatch && confidenceGap < 0.12 && bestSimilarity < 0.85) {
      // Too close to call - reject to prevent misidentification
      console.log(`⚠️ Ambiguous match: ${bestMatch.studentName} (${(bestSimilarity * 100).toFixed(1)}%) vs ${secondBestMatch.studentName} (${(secondBestSimilarity * 100).toFixed(1)}%) - gap too small (${(confidenceGap * 100).toFixed(1)}%)`);
      return null;
    }

    // Additional validation: For medium confidence, be extra cautious
    if (bestMatch.confidence < HIGH_CONFIDENCE) {
      // Check if this is a multi-angle match with good coverage
      const studentData = studentMatches.get(bestMatch.studentId);
      if (studentData && studentData.angleSimilarities.length > 1) {
        // Calculate average similarity across angles
        const avgSimilarity = studentData.angleSimilarities.reduce((a, b) => a + b, 0) / studentData.angleSimilarities.length;

        // Require average similarity to be at least 75% of best similarity
        if (avgSimilarity < bestSimilarity * 0.75) {
          console.log(`⚠️ Inconsistent multi-angle match for ${bestMatch.studentName}: best=${(bestSimilarity * 100).toFixed(1)}%, avg=${(avgSimilarity * 100).toFixed(1)}%`);
          return null;
        }
      }
    }

    // All validations passed
    return bestMatch;
  }

  return null;
}

/**
 * Generate stable ID for a face
 */
export function generateStableFaceId(embedding: Float32Array): string {
  // Use first few values of embedding to create a stable ID
  const sample = Array.from(embedding.slice(0, 8))
    .map(v => Math.round(v * 1000))
    .join('-');

  return `face-${sample}`;
}
