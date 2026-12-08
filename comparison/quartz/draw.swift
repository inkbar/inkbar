// Draws one page of a PDF with Quartz into a PNG, through PDFKit as Preview draws it: the page's
// crop box at its own /Rotate, annotations included, 2 pixels per point, on white, in sRGB.
//
//   draw <pdf> <page> <out.png> [password]
//
// Exits 2 with a message when the document or the page cannot be opened, 1 when the picture
// cannot be written.
import CoreGraphics
import Foundation
import ImageIO
import PDFKit
import UniformTypeIdentifiers

func fail(_ code: Int32, _ message: String) -> Never {
  FileHandle.standardError.write(Data("\(message)\n".utf8))
  exit(code)
}

let args = CommandLine.arguments
guard args.count == 4 || args.count == 5 else {
  fail(64, "usage: draw <pdf> <page> <out.png> [password]")
}
guard let document = PDFDocument(url: URL(fileURLWithPath: args[1])) else {
  fail(2, "could not open \(args[1])")
}
if document.isLocked && !(args.count == 5 && document.unlock(withPassword: args[4])) {
  fail(2, "could not unlock \(args[1])")
}
guard let number = Int(args[2]), number >= 1, number <= document.pageCount,
  let page = document.page(at: number - 1)
else {
  fail(2, "no page \(args[2]) in \(args[1]), which has \(document.pageCount)")
}

let pixelsPerPoint: CGFloat = 2
let box = page.bounds(for: .cropBox)
let turned = ((page.rotation % 360) + 360) % 180 != 0
let pointSize = turned ? CGSize(width: box.height, height: box.width) : box.size
// Rounded as the other renderers' page sizes are.
let width = Int((pointSize.width * pixelsPerPoint).rounded())
let height = Int((pointSize.height * pixelsPerPoint).rounded())
guard width > 0, height > 0 else { fail(2, "page \(number) is empty") }

let sRGB = CGColorSpace(name: CGColorSpace.sRGB)!
guard
  let context = CGContext(
    data: nil, width: width, height: height, bitsPerComponent: 8, bytesPerRow: 0,
    space: sRGB, bitmapInfo: CGImageAlphaInfo.noneSkipLast.rawValue)
else { fail(1, "could not make a \(width) x \(height) picture") }

context.setFillColor(CGColor(colorSpace: sRGB, components: [1, 1, 1, 1])!)
context.fill(CGRect(x: 0, y: 0, width: width, height: height))
context.scaleBy(x: pixelsPerPoint, y: pixelsPerPoint)
// PDFKit maps the crop box at the page's /Rotate onto the context, then draws the content and
// the annotations. Core Graphics' own drawPDFPage would leave the annotations out.
page.draw(with: .cropBox, to: context)

guard let image = context.makeImage() else { fail(1, "could not finish the picture") }
let out = URL(fileURLWithPath: args[3])
guard
  let destination = CGImageDestinationCreateWithURL(
    out as CFURL, UTType.png.identifier as CFString, 1, nil)
else { fail(1, "could not write \(args[3])") }
CGImageDestinationAddImage(destination, image, nil)
guard CGImageDestinationFinalize(destination) else { fail(1, "could not write \(args[3])") }
