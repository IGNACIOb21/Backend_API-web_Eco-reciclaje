import { describe, expect, it } from 'vitest';
import { editarCategoriaSchema, editarEntidadSchema, nuevaCategoriaSchema, nuevaEntidadSchema } from '../src/validators/catalogos.js';

describe('validación de categorías', () => {
  const categoria = { nombre_categoria: 'Vidrio', codigo: 'vidrio', codigo_color: '#12abEF' };

  it('acepta datos válidos y limpia espacios', () => {
    expect(nuevaCategoriaSchema.parse({ ...categoria, nombre_categoria: ' Vidrio ' }).nombre_categoria).toBe('Vidrio');
  });

  it('rechaza colores fuera del formato #RRGGBB', () => {
    for (const codigo_color of ['verde', '#fff', '#GG0000', '#1234567']) {
      expect(nuevaCategoriaSchema.safeParse({ ...categoria, codigo_color }).success).toBe(false);
    }
  });

  it('rechaza datos inesperados y ediciones vacías', () => {
    expect(nuevaCategoriaSchema.safeParse({ ...categoria, desconocido: true }).success).toBe(false);
    expect(editarCategoriaSchema.safeParse({}).success).toBe(false);
    expect(editarCategoriaSchema.safeParse({ icono: null }).success).toBe(true);
  });
});

describe('validación de entidades', () => {
  it('acepta un tipo conocido y rechaza datos inválidos', () => {
    expect(nuevaEntidadSchema.safeParse({ nombre_entidad: 'Municipio', tipo_entidad: 'municipalidad' }).success).toBe(true);
    expect(nuevaEntidadSchema.safeParse({ nombre_entidad: 'Municipio', tipo_entidad: 'inventado' }).success).toBe(false);
    expect(nuevaEntidadSchema.safeParse({ nombre_entidad: 'Municipio', tipo_entidad: 'otra', correo_contacto: 'no-es-correo' }).success).toBe(false);
    expect(editarEntidadSchema.safeParse({}).success).toBe(false);
  });
});
