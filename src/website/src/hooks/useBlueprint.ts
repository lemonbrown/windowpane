import { useState, useCallback } from 'react'
import { Blueprint, Field, ListField } from '../types'

const initialBlueprint: Blueprint = {
  url: '',
  name: 'My Scraper',
  fields: [],
}

export function useBlueprint() {
  const [blueprint, setBlueprint] = useState<Blueprint>(initialBlueprint)

  const setUrl = useCallback((url: string) => {
    setBlueprint(prev => ({ ...prev, url }))
  }, [])

  const setName = useCallback((name: string) => {
    setBlueprint(prev => ({ ...prev, name }))
  }, [])

  const addField = useCallback((field: Field) => {
    setBlueprint(prev => ({
      ...prev,
      fields: [...prev.fields.filter(f => f.id !== field.id), field],
    }))
  }, [])

  const updateField = useCallback((id: string, updates: Partial<Field>) => {
    setBlueprint(prev => ({
      ...prev,
      fields: prev.fields.map(f => f.id === id ? { ...f, ...updates } : f),
    }))
  }, [])

  const removeField = useCallback((id: string) => {
    setBlueprint(prev => ({
      ...prev,
      fields: prev.fields.filter(f => f.id !== id),
    }))
  }, [])

  const addListField = useCallback((fieldId: string, listField: ListField) => {
    setBlueprint(prev => ({
      ...prev,
      fields: prev.fields.map(f =>
        f.id === fieldId
          ? { ...f, listFields: [...(f.listFields || []).filter(lf => lf.id !== listField.id), listField] }
          : f
      ),
    }))
  }, [])

  const removeListField = useCallback((fieldId: string, listFieldId: string) => {
    setBlueprint(prev => ({
      ...prev,
      fields: prev.fields.map(f =>
        f.id === fieldId
          ? { ...f, listFields: (f.listFields || []).filter(lf => lf.id !== listFieldId) }
          : f
      ),
    }))
  }, [])

  const reset = useCallback(() => {
    setBlueprint(initialBlueprint)
  }, [])

  const toBlueprintJSON = useCallback(() => {
    const result: Record<string, unknown> = {}
    for (const field of blueprint.fields) {
      if (field.isList) {
        const listFields: Record<string, unknown> = {}
        for (const lf of field.listFields || []) {
          listFields[lf.name] = lf.extractType === 'attr'
            ? { selector: lf.selector, extract: 'attr', attribute: lf.attribute }
            : { selector: lf.selector, extract: lf.extractType }
        }
        result[field.name] = {
          selector: field.selector,
          type: 'list',
          fields: listFields,
        }
      } else {
        result[field.name] = field.extractType === 'attr'
          ? { selector: field.selector, extract: 'attr', attribute: field.attribute }
          : { selector: field.selector, extract: field.extractType }
      }
    }
    return result
  }, [blueprint])

  return {
    blueprint,
    setUrl,
    setName,
    addField,
    updateField,
    removeField,
    addListField,
    removeListField,
    reset,
    toBlueprintJSON,
  }
}
