import Foundation
import Vision
import AppKit

struct OcrOutput: Encodable {
    let imagePath: String
    let text: String
    let lineCount: Int
    let avgConfidence: Double?
    let elapsedMs: Int
    let error: String?
}

func recognizeTile(_ cgImage: CGImage) throws -> [(String, Double)] {
    let request = VNRecognizeTextRequest()
    request.recognitionLevel = .accurate
    request.recognitionLanguages = ["ko-KR", "en-US"]
    request.usesLanguageCorrection = true

    let handler = VNImageRequestHandler(cgImage: cgImage, options: [:])
    try handler.perform([request])

    var out: [(String, Double)] = []
    for obs in request.results ?? [] {
        if let top = obs.topCandidates(1).first {
            out.append((top.string, Double(top.confidence)))
        }
    }
    return out
}

func runOcr(imagePath: String) -> OcrOutput {
    let start = DispatchTime.now()
    let elapsed: () -> Int = {
        Int((DispatchTime.now().uptimeNanoseconds - start.uptimeNanoseconds) / 1_000_000)
    }

    guard let image = NSImage(contentsOfFile: imagePath),
          let cgImage = image.cgImage(forProposedRect: nil, context: nil, hints: nil) else {
        return OcrOutput(
            imagePath: imagePath,
            text: "",
            lineCount: 0,
            avgConfidence: nil,
            elapsedMs: elapsed(),
            error: "Failed to load image"
        )
    }

    let tileHeight = 1600
    let overlap = 150
    let height = cgImage.height
    let width = cgImage.width

    var tiles: [CGImage] = []
    if height > tileHeight + overlap {
        var y = 0
        while y < height {
            let h = min(tileHeight, height - y)
            if let crop = cgImage.cropping(to: CGRect(x: 0, y: y, width: width, height: h)) {
                tiles.append(crop)
            }
            if y + h >= height { break }
            y += tileHeight - overlap
        }
    } else {
        tiles.append(cgImage)
    }

    var lines: [String] = []
    var confSum: Double = 0
    var prevTileLines = Set<String>()

    do {
        for tile in tiles {
            let pairs = try recognizeTile(tile)
            var currentTileLines = Set<String>()
            for (line, conf) in pairs {
                currentTileLines.insert(line)
                if prevTileLines.contains(line) { continue }
                lines.append(line)
                confSum += conf
            }
            prevTileLines = currentTileLines
        }
    } catch {
        return OcrOutput(
            imagePath: imagePath,
            text: "",
            lineCount: 0,
            avgConfidence: nil,
            elapsedMs: elapsed(),
            error: error.localizedDescription
        )
    }

    let avgConf = lines.isEmpty ? nil : (confSum / Double(lines.count))
    return OcrOutput(
        imagePath: imagePath,
        text: lines.joined(separator: "\n"),
        lineCount: lines.count,
        avgConfidence: avgConf,
        elapsedMs: elapsed(),
        error: nil
    )
}

let paths = Array(CommandLine.arguments.dropFirst())
let encoder = JSONEncoder()
for path in paths {
    let out = runOcr(imagePath: path)
    if let data = try? encoder.encode(out), let line = String(data: data, encoding: .utf8) {
        print(line)
    }
}
