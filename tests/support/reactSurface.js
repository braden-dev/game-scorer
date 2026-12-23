/**
 * Shared React 19 public API stub tail for esbuild-bundled unit tests that
 * provide their own lightweight fake React module (with custom useState /
 * useEffect / useRef semantics).
 *
 * Pass `defined` with the export names already declared by the test's own fake
 * React so we never emit duplicate ES export bindings.
 */
export function reactSurfaceTail(defined = []) {
  const has = new Set(defined)
  const lines = []
  const add = (name, code) => {
    if (!has.has(name)) lines.push(code)
  }

  add('Fragment', `export const Fragment = Symbol.for('fragment')`)
  add('jsx', `export function jsx(type, props, key) { return { type, props: { ...(props ?? {}), key } } }`)
  add('jsxs', `export const jsxs = jsx`)
  add('jsxDEV', `export const jsxDEV = jsx`)
  add('createElement', `export function createElement(type, props, ...children) { return { type, props: { ...(props ?? {}), ...(children.length ? { children: children.length === 1 ? children[0] : children } : {}) } } }`)
  add('useState', `export function useState(initial) { return [typeof initial === 'function' ? initial() : initial, () => {}] }`)
  add('useEffect', `export function useEffect() {}`)
  add('useLayoutEffect', `export function useLayoutEffect() {}`)
  add('useInsertionEffect', `export function useInsertionEffect() {}`)
  add('useRef', `export function useRef(current) { return { current } }`)
  add('useMemo', `export function useMemo(factory) { return factory() }`)
  add('useCallback', `export function useCallback(fn) { return fn }`)
  add('useId', `export function useId() { return ':r0:' }`)
  add('useReducer', `export function useReducer(reducer, init, initArg) { return [typeof initArg === 'function' ? initArg(init) : init, () => {}] }`)
  add('useSyncExternalStore', `export function useSyncExternalStore(_sub, getSnap) { return getSnap() }`)
  add('useImperativeHandle', `export function useImperativeHandle() {}`)
  add('useTransition', `export function useTransition() { return [false, (fn) => fn()] }`)
  add('startTransition', `export function startTransition(fn) { fn() }`)
  add('useDeferredValue', `export function useDeferredValue(v) { return v }`)
  add('useOptimistic', `export function useOptimistic(v) { return [v, () => {}] }`)
  add('useActionState', `export function useActionState(a, init) { return [init, a, false] }`)
  add('use', `export function use(v) { return v }`)
  add('createContext', `export function createContext(defaultValue) { const ctx = { _currentValue: defaultValue, Provider: ({ children }) => children, Consumer: ({ children }) => children?.(defaultValue) }; return ctx }`)
  add('useContext', `export function useContext(ctx) { return ctx?._currentValue }`)
  add('forwardRef', `export function forwardRef(render) { return render }`)
  add('memo', `export function memo(comp) { return comp }`)
  add('lazy', `export function lazy(loader) { const Lazy = () => null; Lazy._loader = loader; return Lazy }`)
  add('Suspense', `export function Suspense({ children }) { return children }`)
  add('StrictMode', `export function StrictMode({ children }) { return children }`)
  add('ViewTransition', `export function ViewTransition({ children }) { return children }`)
  add('isValidElement', `export function isValidElement(el) { return Boolean(el && typeof el === 'object' && 'type' in el) }`)
  add('cloneElement', `export function cloneElement(el, props, ...children) { return { ...el, props: { ...(el?.props ?? {}), ...(props ?? {}), ...(children.length ? { children: children.length === 1 ? children[0] : children } : {}) } } }`)
  add('Children', `export const Children = { map: (c, fn) => (Array.isArray(c) ? c.map(fn) : c == null ? [] : [fn(c, 0)]), forEach: (c, fn) => { (Array.isArray(c) ? c : c == null ? [] : [c]).forEach(fn) }, count: (c) => (Array.isArray(c) ? c.length : c == null ? 0 : 1), toArray: (c) => (Array.isArray(c) ? c : c == null ? [] : [c]), only: (c) => c }`)
  add('Component', `export class Component { constructor(props) { this.props = props } setState() {} render() { return null } }`)
  add('PureComponent', `export class PureComponent extends Component {}`)
  add('version', `export const version = '19.3.1'`)
  add('default', `export default { Fragment, jsx, jsxs, createElement, useState, useEffect, useLayoutEffect, useInsertionEffect, useRef, useMemo, useCallback, useId, useReducer, useSyncExternalStore, useImperativeHandle, useTransition, startTransition, useDeferredValue, useOptimistic, useActionState, use, createContext, useContext, forwardRef, memo, lazy, Suspense, StrictMode, ViewTransition, isValidElement, cloneElement, Children, Component, PureComponent, version }`)

  return `\n${lines.join('\n')}\n`
}
