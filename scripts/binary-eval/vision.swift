// binary-eval engine helper for macOS: Vision OCR for images, PDFKit text and page OCR for PDFs.
// Runs as a long-lived process: one JSON request per stdin line, one JSON reply per stdout line,
// so models load once and the measured time is per file, warm.
//   request: {"id":1,"mode":"image"|"pdf-text"|"pdf-ocr","path":"...","correction":true,"scale":2}
//   reply:   {"id":1,"text":"...","ms":12.3} or {"id":1,"error":"..."}
// OCR lines: observations whose vertical centres are close form one row, joined with a tab in
// left-to-right order (table.ts reads tab-separated rows), rows top to bottom.
// Build: swiftc -O vision.swift -o tbm-vision (scripts/binary-eval/engines.ts does this).

import Foundation
import Vision
import PDFKit
import CoreGraphics
import ImageIO

struct Request: Decodable {
  let id: Int
  let mode: String
  let path: String
  let correction: Bool?
  let scale: Double?
}

func reply(_ obj: [String: Any]) {
  let data = try! JSONSerialization.data(withJSONObject: obj, options: [])
  FileHandle.standardOutput.write(data)
  FileHandle.standardOutput.write("\n".data(using: .utf8)!)
}

func ocr(_ image: CGImage, correction: Bool) throws -> String {
  let req = VNRecognizeTextRequest()
  req.recognitionLevel = .accurate
  req.recognitionLanguages = ["ko-KR", "en-US"]
  req.usesLanguageCorrection = correction
  try VNImageRequestHandler(cgImage: image, options: [:]).perform([req])
  // Boxes in pixels (Vision's are normalised per axis), so gaps and heights compare.
  let W = CGFloat(image.width), H = CGFloat(image.height)
  let obs = (req.results ?? []).compactMap { o -> (CGRect, String)? in
    guard let t = o.topCandidates(1).first else { return nil }
    let b = o.boundingBox
    return (CGRect(x: b.minX * W, y: b.minY * H, width: b.width * W, height: b.height * H), t.string)
  }
  // Vision's origin is bottom-left: higher maxY is nearer the top.
  let sorted = obs.sorted { $0.0.midY > $1.0.midY }
  var rows: [[(CGRect, String)]] = []
  for o in sorted {
    // Against the row's latest piece, not its first: on a slightly rotated page a long line's
    // pieces drift, and sorted by height they still arrive one after another.
    if var last = rows.last, let prev = last.last,
       abs(prev.0.midY - o.0.midY) < min(prev.0.height, o.0.height) * 0.5 {
      last.append(o)
      rows[rows.count - 1] = last
    } else {
      rows.append([o])
    }
  }
  // Always a tab between pieces of a row: see join_row in ocr_helper.py for why not a space.
  return rows.map { row -> String in
    row.sorted { $0.0.minX < $1.0.minX }.map { $0.1 }.joined(separator: "\t")
  }.joined(separator: "\n")
}

func loadImage(_ path: String) throws -> CGImage {
  guard let src = CGImageSourceCreateWithURL(URL(fileURLWithPath: path) as CFURL, nil),
        let img = CGImageSourceCreateImageAtIndex(src, 0, nil) else {
    throw NSError(domain: "tbm", code: 1, userInfo: [NSLocalizedDescriptionKey: "cannot decode image"])
  }
  return img
}

func render(_ page: PDFPage, scale: Double) -> CGImage? {
  let box = page.bounds(for: .mediaBox)
  let w = Int(box.width * scale), h = Int(box.height * scale)
  guard w > 0, h > 0, let ctx = CGContext(data: nil, width: w, height: h, bitsPerComponent: 8, bytesPerRow: 0,
                                         space: CGColorSpaceCreateDeviceRGB(),
                                         bitmapInfo: CGImageAlphaInfo.noneSkipLast.rawValue) else { return nil }
  ctx.setFillColor(CGColor(red: 1, green: 1, blue: 1, alpha: 1))
  ctx.fill(CGRect(x: 0, y: 0, width: w, height: h))
  ctx.scaleBy(x: scale, y: scale)
  page.draw(with: .mediaBox, to: ctx)
  return ctx.makeImage()
}

func handle(_ r: Request) throws -> String {
  let correction = r.correction ?? true
  switch r.mode {
  case "image":
    return try ocr(try loadImage(r.path), correction: correction)
  case "pdf-text", "pdf-ocr":
    guard let doc = PDFDocument(url: URL(fileURLWithPath: r.path)) else {
      throw NSError(domain: "tbm", code: 2, userInfo: [NSLocalizedDescriptionKey: "cannot open PDF"])
    }
    var pages: [String] = []
    for i in 0..<doc.pageCount {
      guard let page = doc.page(at: i) else { continue }
      if r.mode == "pdf-text" {
        pages.append(page.string ?? "")
      } else if let img = render(page, scale: r.scale ?? 2) {
        pages.append(try ocr(img, correction: correction))
      }
    }
    return pages.joined(separator: "\n\u{0C}\n")
  default:
    throw NSError(domain: "tbm", code: 3, userInfo: [NSLocalizedDescriptionKey: "unknown mode"])
  }
}

setvbuf(stdout, nil, _IOLBF, 0)
while let line = readLine() {
  guard let data = line.data(using: .utf8), let r = try? JSONDecoder().decode(Request.self, from: data) else {
    reply(["id": -1, "error": "bad request"])
    continue
  }
  let t0 = DispatchTime.now().uptimeNanoseconds
  do {
    let text = try autoreleasepool { try handle(r) }
    let ms = Double(DispatchTime.now().uptimeNanoseconds - t0) / 1e6
    reply(["id": r.id, "text": text, "ms": ms])
  } catch {
    reply(["id": r.id, "error": error.localizedDescription])
  }
}
