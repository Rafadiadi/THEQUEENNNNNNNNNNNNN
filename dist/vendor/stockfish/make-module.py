# Turns stockfish.js's self-starting script into a module that exports the engine
# factory. Usage: python make-module.py stockfish-19-single.js stockfish.js
import sys
s = open(sys.argv[1], encoding='utf8').read()
start = s.index('!function(){function e(){'); end = s.index('}"undefined"!=typeof globalThis&&"string"==typeof globalThis.name', start) + 1
head = s[:start].rstrip().removesuffix('*/').rstrip()
body = s[start + len('!function(){'):end]
assert body.startswith('function e(){') and 'return"object"==typeof exports' in body
body = body.replace('return"object"==typeof exports', 'return t;return"object"==typeof exports')
node = 'a=globalThis.process?.versions?.node&&"renderer"!=globalThis.process?.type'
assert body.count(node) == 1
body = body.replace(node, 'a=!1')  # modules have no require(), so never take the Node path
# The page always passes wasmBinary, so the file name lookups are not needed.
open(sys.argv[2], 'w', encoding='utf8', newline='\n').write(
  head + '\n *\n * Changed for Pion: only the engine factory is kept and exported as a module.\n */\n' + body + '\nexport default options => e()(options);\n')
