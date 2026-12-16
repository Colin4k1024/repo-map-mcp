/**
 * Public surface of the ontology engine. Everything here is dependency-free
 * (Node built-ins only) so the DeepSeek Harness plugin and the standalone demo
 * share one implementation.
 * @module @semantica/dsh-ontology-modeler/engine
 */

export * from './model.js'
export * from './fsext.js'
export * from './extract.js'
export * from './export.js'
export * from './agentsmd.js'
export * from './query.js'