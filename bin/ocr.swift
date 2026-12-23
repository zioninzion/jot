// Reads the text in pictures with macOS's own recognition: ocr.swift PAGE.png...
// One JSON line for each line of text: [picture number, left, right, baseline, height, text], from 0 to 1.
import Foundation
import Vision
for (n, path) in CommandLine.arguments.dropFirst().enumerated() {
  let request = VNRecognizeTextRequest()
  request.recognitionLevel = .accurate
  request.usesLanguageCorrection = true
  request.recognitionLanguages = ["en-US"]
  try VNImageRequestHandler(url: URL(fileURLWithPath: path)).perform([request])
  for o in request.results ?? [] {
    guard let t = o.topCandidates(1).first else { continue }
    let b = o.boundingBox
    let row: [Any] = [n, b.minX, b.maxX, 1 - b.minY, b.height, t.string]
    print(String(data: try JSONSerialization.data(withJSONObject: row), encoding: .utf8)!)
  }
}
